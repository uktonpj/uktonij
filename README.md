# উক্ত নতুন পাড়া ইসলামী যুবসমাজ — Cloudflare Free Starter

বাংলা-প্রধান responsive public website + সদস্য/দায়িত্বপ্রাপ্ত/Admin dashboard. Cloudflare Pages + Pages Functions + D1 দিয়ে চালানোর জন্য তৈরি।

## গুরুত্বপূর্ণ
- এটি একটি deployable starter implementation; প্রথমবার চালুর আগে Cloudflare D1 database, binding এবং secrets configure করতে হবে।
- বাস্তব সদস্যের তথ্য এখনো যোগ করা হয়নি। ১০০ জন সদস্যের আসল তালিকা অ্যাডমিন প্যানেল থেকে যোগ করতে হবে; কোনো ভুয়া ব্যক্তিগত তথ্য seed করা হয়নি।
- প্রতি ১০ জন সদস্যে ১ জন দায়িত্বপ্রাপ্ত রাখার নিয়ম API-তে enforce করা হয়েছে। নতুন সদস্য যোগ করার আগে দায়িত্বপ্রাপ্তদের অ্যাকাউন্ট তৈরি করতে হবে।
- পেমেন্ট এন্ট্রি কেবল `collector` role করতে পারে। সদস্য শুধু নিজের হিসাব দেখেন; Admin সব হিসাব দেখতে ও ব্যবস্থাপনা করতে পারেন।
- পেমেন্ট অনলাইন গেটওয়ে নয়; নগদ/বিকাশ/নগদ/রকেট/ব্যাংকে বাস্তবে টাকা পাওয়ার পর দায়িত্বপ্রাপ্ত ব্যক্তি হাতে রেকর্ড করবেন।

## ফোল্ডার
- `public/` — static website
- `functions/api/[[path]].js` — Pages Functions API
- `migrations/0001_init.sql` — D1 schema
- `wrangler.toml.example` — Wrangler configuration template

## Cloudflare Pages সেটআপ (GitHub পদ্ধতি)
1. এই ZIP extract করে পুরো project একটি GitHub repository-তে upload করুন। `public`, `functions`, `migrations` ফোল্ডারগুলো repository root-এ থাকতে হবে।
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git নির্বাচন করে repository connect করুন।
3. Framework preset: None; Build command ফাঁকা রাখুন; Build output directory: `public`; Root directory: `/`। Deploy করুন।
4. Cloudflare Dashboard → Storage & databases → D1 SQL Database → Create database. নাম দিন `ukt-notun-para-db`।
5. Pages project → Settings → Functions → D1 database bindings → Add binding: Variable name `DB`, database আপনার তৈরি D1। Save করুন এবং নতুন deployment দিন।
6. D1 database → Console-এ `migrations/0001_init.sql`-এর SQL execute করুন।
7. Pages project → Settings → Variables and Secrets → Production-এ দুটি secret যোগ করুন:
   - `SESSION_SECRET`: কমপক্ষে 32 random bytes-এর দীর্ঘ random secret
   - `SETUP_SECRET`: আলাদা শক্তিশালী one-time setup secret
   Save করে redeploy করুন। Secret কাউকে পাঠাবেন না বা GitHub-এ commit করবেন না।
8. Site-এর `/setup.html` পেজ খুলে Setup Secret, Admin-এর নাম, মোবাইল নম্বর ও শক্তিশালী পাসওয়ার্ড দিয়ে প্রথম Admin তৈরি করুন।

## Initial Admin Setup
প্রথম Admin তৈরি করতে site-এর `https://YOUR-PAGES-DOMAIN/setup.html` পেজ খুলুন। সেখানে Setup Secret, Admin-এর নাম, মোবাইল নম্বর ও শক্তিশালী পাসওয়ার্ড লিখে submit করুন। চাইলে নিচের API request-ও ব্যবহার করতে পারেন:

`POST https://YOUR-PAGES-DOMAIN/api/setup/init`

JSON body:

```json
{
  "setupSecret": "YOUR_SETUP_SECRET",
  "name": "Admin Name",
  "phone": "01XXXXXXXXX",
  "password": "AtLeast12Characters!"
}
```

সফল হলে response-এর session cookie browser-এ বসে যাবে না যদি API call অন্য client থেকে করা হয়। সহজ পদ্ধতি: নিজের browser-এর developer console থেকে নিচের fetch চালান (YOUR-PAGES-DOMAIN এবং তথ্য নিজের মতো বদলাবেন):

```js
fetch('/api/setup/init', {
  method: 'POST',
  headers: {'content-type':'application/json'},
  credentials: 'same-origin',
  body: JSON.stringify({
    setupSecret: 'YOUR_SETUP_SECRET',
    name: 'আপনার নাম',
    phone: '01XXXXXXXXX',
    password: 'আপনার-১২-অক্ষরের-শক্তিশালী-পাসওয়ার্ড'
  })
}).then(r => r.json()).then(console.log)
```

সফল হলে session cookie তৈরি হবে। এরপর মূল ওয়েবসাইটে গিয়ে লগইন করুন। Setup একবারই কাজ করবে; Admin তৈরি হয়ে গেলে route স্বয়ংক্রিয়ভাবে বন্ধ হবে। নিরাপত্তার জন্য প্রথম Admin তৈরি করার পর Cloudflare settings থেকে `SETUP_SECRET` মুছে ফেলুন এবং redeploy করুন।

## ব্যবহার শুরু
1. Admin login করে আগে দায়িত্বপ্রাপ্তদের account তৈরি করুন (১০০ সদস্যের জন্য ১০টি account)।
2. এরপর সদস্য যোগ করুন। সিস্টেম সর্বনিম্ন সদস্যসংখ্যার দায়িত্বপ্রাপ্তকে অগ্রাধিকার দিয়ে সর্বোচ্চ ১০ জন করে সদস্য assign করবে।
3. প্রতিটি সদস্যের মাসিক চাঁদা ও যোগদানের মাস নির্ধারণ করুন।
4. সদস্যরা তাদের account দিয়ে নিজের হিসাব দেখতে পারবেন।
5. দায়িত্বপ্রাপ্তরা নিজেদের account দিয়ে assigned member-এর মাসিক payment record করবেন।

## স্থানীয় Preview
Static অংশ `public/index.html` ফাইল সরাসরি browser-এ খুলে দেখা যায়; API/login কাজ করতে Cloudflare Pages Functions এবং D1 binding প্রয়োজন।

## সীমাবদ্ধতা ও পরবর্তী কাজ
- এই starter-এ password hashing (PBKDF2), signed HttpOnly session cookie, role checks, same-origin mutation check এবং audit log আছে। Production চালুর আগে security review, backup/export routine এবং login rate limiting যোগ করা উচিত।
- Public membership form আবেদন জমা রাখে; অনুমোদনের পর Admin-কে সদস্য account তৈরি করতে হবে।
- Admin dashboard-এর payment report month-wise; সদস্যদের বকেয়া সদস্যের যোগদানের মাস থেকে বর্তমান মাস পর্যন্ত হিসাব করে।
- Cloudflare Free limits পরিবর্তিত হতে পারে; ড্যাশবোর্ডে usage নিয়মিত দেখুন।
