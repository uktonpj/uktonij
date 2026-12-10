const COOKIE = "unpy_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
const enc = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
}
function fail(message, status = 400) { return json({ ok: false, error: message }, status); }
function b64(bytes) { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_"); }
function unb64(s) { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function hmac(secret, value) { const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]); return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(value))); }
async function sign(payload, secret) { const body = b64(enc.encode(JSON.stringify(payload))); return `${body}.${b64(await hmac(secret, body))}`; }
async function verify(token, secret) { try { const [body, sig] = token.split("."); if (!body || !sig) return null; const expected = b64(await hmac(secret, body)); if (expected !== sig) return null; const payload = JSON.parse(new TextDecoder().decode(unb64(body))); if (payload.exp < Date.now() / 1000) return null; return payload; } catch { return null; } }
function cookieValue(request, name) { const raw = request.headers.get("Cookie") || ""; const item = raw.split(";").map(x => x.trim()).find(x => x.startsWith(name + "=")); return item ? item.slice(name.length + 1) : ""; }
function cookieHeader(value, maxAge = SESSION_SECONDS) { return `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`; }
async function passwordHash(password, saltText) { const salt = saltText ? unb64(saltText) : crypto.getRandomValues(new Uint8Array(16)); const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]); const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, material, 256); return `${b64(salt)}.${b64(new Uint8Array(bits))}`; }
async function passwordMatches(password, stored) { const [salt, hash] = (stored || "").split("."); if (!salt || !hash) return false; const calculated = (await passwordHash(password, salt)).split(".")[1]; if (calculated.length !== hash.length) return false; let diff = 0; for (let i = 0; i < hash.length; i++) diff |= calculated.charCodeAt(i) ^ hash.charCodeAt(i); return diff === 0; }
function id() { return crypto.randomUUID(); }
function validPhone(phone) { return typeof phone === "string" && /^[0-9+\- ]{8,20}$/.test(phone.trim()); }
function validMonth(month) { return typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month); }
async function body(request) { try { return await request.json(); } catch { return null; } }
async function currentUser(request, env) { const token = cookieValue(request, COOKIE); if (!token || !env.SESSION_SECRET) return null; const session = await verify(token, env.SESSION_SECRET); if (!session) return null; return await env.DB.prepare("SELECT id,name,phone,role,monthly_fee,joined_month,collector_id,active FROM users WHERE id=? AND active=1").bind(session.uid).first(); }
function requireOrigin(request) { const origin = request.headers.get("Origin"); return !origin || origin === new URL(request.url).origin; }
async function audit(env, actor, action, target, details = {}) { await env.DB.prepare("INSERT INTO audit_logs (id,actor_id,action,target_id,details) VALUES (?,?,?,?,?)").bind(id(), actor, action, target || null, JSON.stringify(details)).run(); }
function publicUser(u) { return { id: u.id, name: u.name, phone: u.phone, role: u.role, monthly_fee: u.monthly_fee, joined_month: u.joined_month, collector_id: u.collector_id }; }
function monthNow() { return new Date().toISOString().slice(0, 7); }
function monthRange(from, to) { const out = []; let [y,m] = from.split("-").map(Number); const [ey,em] = to.split("-").map(Number); while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2,"0")}`); m++; if (m > 12) { m=1; y++; } if (out.length > 240) break; } return out; }

export async function onRequest({ request, env }) {
  const url = new URL(request.url); const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, ""); const method = request.method.toUpperCase();
  if (!env.DB) return fail("D1 Database binding 'DB' is not configured.", 503);
  if (["POST","PUT","PATCH","DELETE"].includes(method) && !requireOrigin(request)) return fail("Invalid request origin.", 403);

  if (path === "health" && method === "GET") return json({ ok: true, service: "Ukt Notun Para API" });

  if (path === "setup/init" && method === "POST") {
    const data = await body(request); if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return fail("SESSION_SECRET is not configured. Add a long secret in Cloudflare Pages settings.", 503);
    if (!data || !env.SETUP_SECRET || data.setupSecret !== env.SETUP_SECRET) return fail("Setup secret is incorrect or not configured.", 403);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").first(); if (count?.n) return fail("Initial setup is already complete.", 409);
    if (!data.name || !validPhone(data.phone) || typeof data.password !== "string" || data.password.length < 12) return fail("নাম, সঠিক মোবাইল নম্বর এবং কমপক্ষে ১২ অক্ষরের পাসওয়ার্ড দিন।");
    const uid = id(), hash = await passwordHash(data.password);
    await env.DB.prepare("INSERT INTO users (id,name,phone,role,password_hash,monthly_fee,joined_month) VALUES (?,?,?,'admin',?,0,?)").bind(uid, data.name.trim(), data.phone.trim(), hash, monthNow()).run();
    await audit(env, uid, "initial_admin_created", uid);
    const token = await sign({ uid, exp: Math.floor(Date.now()/1000) + SESSION_SECONDS }, env.SESSION_SECRET);
    return json({ ok: true, user: { id: uid, name: data.name.trim(), phone: data.phone.trim(), role: "admin" } }, 201, { "set-cookie": cookieHeader(token) });
  }

  if (path === "auth/login" && method === "POST") {
    const data = await body(request); if (!data || !validPhone(data.phone) || typeof data.password !== "string") return fail("মোবাইল নম্বর ও পাসওয়ার্ড দিন।");
    const user = await env.DB.prepare("SELECT * FROM users WHERE phone=? AND active=1").bind(data.phone.trim()).first();
    if (!user || !(await passwordMatches(data.password, user.password_hash))) return fail("মোবাইল নম্বর অথবা পাসওয়ার্ড সঠিক নয়।", 401);
    const token = await sign({ uid: user.id, exp: Math.floor(Date.now()/1000) + SESSION_SECONDS }, env.SESSION_SECRET);
    return json({ ok: true, user: publicUser(user) }, 200, { "set-cookie": cookieHeader(token) });
  }
  if (path === "auth/logout" && method === "POST") return json({ ok: true }, 200, { "set-cookie": cookieHeader("", 0) });
  const user = await currentUser(request, env);
  if (path === "auth/me" && method === "GET") return user ? json({ ok: true, user: publicUser(user) }) : fail("লগইন প্রয়োজন।", 401);
  if (!user) return fail("লগইন প্রয়োজন।", 401);

  if (path === "dashboard" && method === "GET") {
    if (user.role === "member") {
      const payments = await env.DB.prepare("SELECT due_month,amount,method,reference,paid_at FROM payments WHERE member_id=? ORDER BY due_month DESC").bind(user.id).all();
      const paid = new Set((payments.results || []).map(p => p.due_month)); const dueMonths = monthRange(user.joined_month, monthNow()).filter(m => !paid.has(m));
      return json({ ok:true, user:publicUser(user), payments:payments.results || [], dueMonths, outstanding:dueMonths.length * user.monthly_fee });
    }
    const scope = user.role === "admin" ? "" : " WHERE collector_id=?";
    const members = user.role === "admin"
      ? await env.DB.prepare("SELECT id,name,phone,monthly_fee,joined_month,collector_id FROM users WHERE role='member' AND active=1 ORDER BY name").all()
      : await env.DB.prepare("SELECT id,name,phone,monthly_fee,joined_month,collector_id FROM users WHERE role='member' AND active=1 AND collector_id=? ORDER BY name").bind(user.id).all();
    const collectors = user.role === "admin" ? await env.DB.prepare("SELECT u.id,u.name,u.phone,COUNT(m.id) AS member_count FROM users u LEFT JOIN users m ON m.collector_id=u.id AND m.role='member' AND m.active=1 WHERE u.role='collector' AND u.active=1 GROUP BY u.id ORDER BY u.name").all() : { results: [] };
    const payments = user.role === "admin"
      ? await env.DB.prepare("SELECT p.*,m.name AS member_name,c.name AS collector_name FROM payments p JOIN users m ON m.id=p.member_id JOIN users c ON c.id=p.recorded_by ORDER BY p.paid_at DESC LIMIT 100").all()
      : await env.DB.prepare("SELECT p.*,m.name AS member_name,c.name AS collector_name FROM payments p JOIN users m ON m.id=p.member_id JOIN users c ON c.id=p.recorded_by WHERE m.collector_id=? ORDER BY p.paid_at DESC LIMIT 100").bind(user.id).all();
    const count = members.results?.length || 0; const totalDue = (members.results || []).reduce((s,m)=>s + Number(m.monthly_fee||0),0);
    return json({ ok:true,user:publicUser(user),members:members.results||[],collectors:collectors.results||[],payments:payments.results||[],memberCount:count,monthlyExpected:totalDue,requiredCollectors:Math.ceil(count/10) });
  }

  if (path === "members" && method === "GET") {
    if (user.role === "member") return json({ ok:true,members:[publicUser(user)] });
    const result = user.role === "admin"
      ? await env.DB.prepare("SELECT id,name,phone,monthly_fee,joined_month,collector_id FROM users WHERE role='member' AND active=1 ORDER BY name").all()
      : await env.DB.prepare("SELECT id,name,phone,monthly_fee,joined_month,collector_id FROM users WHERE role='member' AND active=1 AND collector_id=? ORDER BY name").bind(user.id).all();
    return json({ ok:true,members:result.results||[] });
  }

  if (path === "members" && method === "POST") {
    if (user.role !== "admin") return fail("শুধু Admin সদস্য যোগ করতে পারবেন।",403);
    const data = await body(request); if (!data || !data.name?.trim() || !validPhone(data.phone) || typeof data.password !== "string" || data.password.length < 12 || !Number.isInteger(Number(data.monthly_fee)) || Number(data.monthly_fee)<0 || !validMonth(data.joined_month)) return fail("সদস্যের তথ্য, মাসিক চাঁদা, যোগদানের মাস এবং কমপক্ষে ১২ অক্ষরের পাসওয়ার্ড সঠিকভাবে দিন।");
    const existing = await env.DB.prepare("SELECT id FROM users WHERE phone=?").bind(data.phone.trim()).first(); if (existing) return fail("এই মোবাইল নম্বর দিয়ে অ্যাকাউন্ট আছে।",409);
    const collectors = await env.DB.prepare("SELECT id,(SELECT COUNT(*) FROM users m WHERE m.collector_id=u.id AND m.role='member' AND m.active=1) AS n FROM users u WHERE role='collector' AND active=1 ORDER BY n ASC").all();
    const collector = (collectors.results||[]).find(c=>c.n<10); if (!collector) return fail(`সদস্যের জন্য জায়গা নেই। আগে আরও দায়িত্বপ্রাপ্ত ব্যক্তি যোগ করুন। প্রয়োজনীয় দায়িত্বপ্রাপ্ত: ${Math.ceil(((await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='member' AND active=1").first()).n+1)/10)} জন।`,409);
    const uid=id(), hash=await passwordHash(data.password);
    await env.DB.prepare("INSERT INTO users (id,name,phone,role,password_hash,monthly_fee,joined_month,collector_id) VALUES (?,?,?,'member',?,?,?,?)").bind(uid,data.name.trim(),data.phone.trim(),hash,Number(data.monthly_fee),data.joined_month,collector.id).run();
    await audit(env,user.id,"member_created",uid,{collector_id:collector.id,monthly_fee:Number(data.monthly_fee)});
    return json({ok:true,id:uid,collector_id:collector.id},201);
  }

  if (path === "collectors" && method === "POST") {
    if (user.role !== "admin") return fail("শুধু Admin দায়িত্বপ্রাপ্ত ব্যক্তি যোগ করতে পারবেন।",403);
    const data=await body(request); if(!data||!data.name?.trim()||!validPhone(data.phone)||typeof data.password!=="string"||data.password.length<12) return fail("নাম, মোবাইল নম্বর ও কমপক্ষে ১২ অক্ষরের পাসওয়ার্ড দিন।");
    if(await env.DB.prepare("SELECT id FROM users WHERE phone=?").bind(data.phone.trim()).first()) return fail("এই মোবাইল নম্বর দিয়ে অ্যাকাউন্ট আছে।",409);
    const uid=id(),hash=await passwordHash(data.password);
    await env.DB.prepare("INSERT INTO users (id,name,phone,role,password_hash,monthly_fee,joined_month) VALUES (?,?,?,'collector',?,0,?)").bind(uid,data.name.trim(),data.phone.trim(),hash,monthNow()).run();
    await audit(env,user.id,"collector_created",uid);
    return json({ok:true,id:uid},201);
  }

  if (path === "members/assign" && method === "POST") {
    if(user.role!=="admin") return fail("শুধু Admin দায়িত্ব পুনর্বণ্টন করতে পারবেন।",403);
    const data=await body(request); if(!data?.member_id||!data?.collector_id) return fail("সদস্য ও দায়িত্বপ্রাপ্ত নির্বাচন করুন।");
    const collector=await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='collector' AND active=1").bind(data.collector_id).first(); if(!collector) return fail("দায়িত্বপ্রাপ্ত ব্যক্তি পাওয়া যায়নি।",404);
    const n=await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE collector_id=? AND role='member' AND active=1").bind(data.collector_id).first(); if(n.n>=10) return fail("একজন দায়িত্বপ্রাপ্তের অধীনে সর্বোচ্চ ১০ জন সদস্য রাখা যাবে।",409);
    const member=await env.DB.prepare("SELECT id FROM users WHERE id=? AND role='member' AND active=1").bind(data.member_id).first(); if(!member) return fail("সদস্য পাওয়া যায়নি।",404);
    await env.DB.prepare("UPDATE users SET collector_id=? WHERE id=?").bind(data.collector_id,data.member_id).run(); await audit(env,user.id,"member_reassigned",data.member_id,{collector_id:data.collector_id}); return json({ok:true});
  }

  if (path === "payments" && method === "GET") {
    const month=url.searchParams.get("month"); if(month&&!validMonth(month)) return fail("মাসের ফরম্যাট YYYY-MM হতে হবে।");
    let result;
    if(user.role==="member") result=await env.DB.prepare("SELECT p.*,m.name AS member_name FROM payments p JOIN users m ON m.id=p.member_id WHERE p.member_id=? AND (? IS NULL OR p.due_month=?) ORDER BY p.due_month DESC").bind(user.id,month,month).all();
    else if(user.role==="admin") result=await env.DB.prepare("SELECT p.*,m.name AS member_name,c.name AS collector_name FROM payments p JOIN users m ON m.id=p.member_id JOIN users c ON c.id=p.recorded_by WHERE (? IS NULL OR p.due_month=?) ORDER BY p.due_month DESC LIMIT 500").bind(month,month).all();
    else result=await env.DB.prepare("SELECT p.*,m.name AS member_name,c.name AS collector_name FROM payments p JOIN users m ON m.id=p.member_id JOIN users c ON c.id=p.recorded_by WHERE m.collector_id=? AND (? IS NULL OR p.due_month=?) ORDER BY p.due_month DESC LIMIT 300").bind(user.id,month,month).all();
    return json({ok:true,payments:result.results||[]});
  }

  if (path === "payments" && method === "POST") {
    if(user.role!=="collector") return fail("শুধু দায়িত্বপ্রাপ্ত ব্যক্তি পেমেন্ট এন্ট্রি করতে পারবেন।",403);
    const data=await body(request); if(!data?.member_id||!validMonth(data.due_month)||!Number.isInteger(Number(data.amount))||Number(data.amount)<=0||!['cash','bkash','nagad','rocket','bank'].includes(data.method)) return fail("পেমেন্টের তথ্য সঠিকভাবে দিন।");
    const member=await env.DB.prepare("SELECT id,name,monthly_fee FROM users WHERE id=? AND role='member' AND collector_id=? AND active=1").bind(data.member_id,user.id).first(); if(!member) return fail("এই সদস্য আপনার দায়িত্বে নেই।",403);
    if(Number(data.amount)!==Number(member.monthly_fee)) return fail(`এই সদস্যের নির্ধারিত মাসিক চাঁদা ${member.monthly_fee} টাকা।`,400);
    const paymentId=id();
    try { await env.DB.prepare("INSERT INTO payments (id,member_id,due_month,amount,method,reference,paid_at,recorded_by) VALUES (?,?,?,?,?,?,?,?)").bind(paymentId,member.id,data.due_month,Number(data.amount),data.method,(data.reference||"").slice(0,80),new Date().toISOString(),user.id).run(); }
    catch { return fail("এই মাসের চাঁদা আগে জমা হয়েছে অথবা তথ্য সংরক্ষণ করা যায়নি।",409); }
    await audit(env,user.id,"payment_recorded",paymentId,{member_id:member.id,due_month:data.due_month,amount:Number(data.amount),method:data.method});
    return json({ok:true,id:paymentId},201);
  }

  if (path === "join-requests" && method === "POST") {
    const data=await body(request); if(!data?.name?.trim()||!validPhone(data.phone)) return fail("নাম ও সঠিক মোবাইল নম্বর দিন।");
    await env.DB.prepare("INSERT INTO join_requests (id,name,phone,area,message) VALUES (?,?,?,?,?)").bind(id(),data.name.trim().slice(0,80),data.phone.trim(),(data.area||"").slice(0,160),(data.message||"").slice(0,500)).run(); return json({ok:true},201);
  }
  if (path === "join-requests" && method === "GET") {
    if(user.role!=="admin") return fail("শুধু Admin আবেদন দেখতে পারবেন।",403);
    const result=await env.DB.prepare("SELECT * FROM join_requests ORDER BY created_at DESC LIMIT 200").all(); return json({ok:true,requests:result.results||[]});
  }
  if (path === "join-requests/status" && method === "POST") {
    if(user.role!=="admin") return fail("শুধু Admin আবেদন আপডেট করতে পারবেন।",403);
    const data=await body(request); if(!data?.id||!['approved','rejected'].includes(data.status)) return fail("আবেদনের তথ্য সঠিক নয়।");
    await env.DB.prepare("UPDATE join_requests SET status=? WHERE id=?").bind(data.status,data.id).run(); await audit(env,user.id,"join_request_status",data.id,{status:data.status}); return json({ok:true});
  }
  if (path === "reports/summary" && method === "GET") {
    if(user.role!=="admin") return fail("শুধু Admin রিপোর্ট দেখতে পারবেন।",403);
    const month=url.searchParams.get("month")||monthNow(); if(!validMonth(month)) return fail("মাসের ফরম্যাট YYYY-MM হতে হবে।");
    const [members,collectors,paid,requests]=await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(monthly_fee),0) AS monthly_expected FROM users WHERE role='member' AND active=1").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role='collector' AND active=1").first(),
      env.DB.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(amount),0) AS amount FROM payments WHERE due_month=?").bind(month).first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM join_requests WHERE status='pending'").first()
    ]);
    const byCollector=await env.DB.prepare("SELECT c.id,c.name,COUNT(DISTINCT m.id) AS member_count,COALESCE(SUM(CASE WHEN p.due_month=? THEN p.amount ELSE 0 END),0) AS collected FROM users c LEFT JOIN users m ON m.collector_id=c.id AND m.role='member' AND m.active=1 LEFT JOIN payments p ON p.member_id=m.id WHERE c.role='collector' AND c.active=1 GROUP BY c.id ORDER BY c.name").bind(month).all();
    return json({ok:true,month,members,collectors,paid,requests,requiredCollectors:Math.ceil((members?.n||0)/10),byCollector:byCollector.results||[]});
  }
  if (path === "audit" && method === "GET") {
    if(user.role!=="admin") return fail("শুধু Admin activity log দেখতে পারবেন।",403);
    const result=await env.DB.prepare("SELECT a.*,u.name AS actor_name FROM audit_logs a JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC LIMIT 100").all(); return json({ok:true,logs:result.results||[]});
  }
  return fail("API route পাওয়া যায়নি।",404);
}
