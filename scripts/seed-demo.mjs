// Adds demo courses (lessons + quiz + spoken exam), exams and scripts to a running Script Checker server
// through the normal admin API. Safe to run twice: anything whose title already exists is skipped.
//
// Usage (your password stays on your own computer):
//   ADMIN_URL=https://your-app.onrender.com ADMIN_PASSWORD=yourpassword node scripts/seed-demo.mjs
// Windows PowerShell:
//   $env:ADMIN_URL="https://your-app.onrender.com"; $env:ADMIN_PASSWORD="yourpassword"; node scripts/seed-demo.mjs
//
// All brands, products and prices below are made up for the demo.

const BASE = (process.env.ADMIN_URL || 'http://localhost:3000').replace(/\/+$/, '');
const PASSWORD = process.env.ADMIN_PASSWORD;
if (!PASSWORD) {
  console.error('Set ADMIN_PASSWORD (and ADMIN_URL for the live site) first. See the top of this file.');
  process.exit(1);
}

// ---------------------------------------------------------------- demo content

const courses = [
  {
    title: 'Nova X5 smartphone: product basics',
    description: 'Everything a brand promoter needs to present the Nova X5 with confidence: the key features, how to talk to customers, and the store rules. (Demo brand.)',
    passMark: 70,
    lessons: [
      {
        title: 'Meet the Nova X5',
        body: 'The Nova X5 is our mid-range phone for young professionals and students.\n\nKey features to remember:\n- 6.6 inch AMOLED display, 120 Hz, easy to read in sunlight\n- 50 MP main camera with night mode\n- 5000 mAh battery with 33 W fast charging (0 to 50% in about 25 minutes)\n- 8 GB RAM and 128 GB storage\n- 2 years official warranty and free screen replacement in the first 6 months\n\nDemo price: 24,999 Taka. Launch offer: free earbuds with every purchase until 31 January.',
      },
      {
        title: 'Talking to customers',
        body: 'A good pitch follows five steps.\n\n1. Greet: smile, make eye contact and introduce yourself and the brand.\n2. Ask: find out what the customer needs. Photos? Battery? Gaming? Budget?\n3. Show: put the phone in their hand and demo the feature that matches their need.\n4. Handle doubts: listen fully, agree with the feeling, then answer with a fact.\n5. Close: repeat the main benefit, mention the offer, and invite them to buy today.\n\nNever speak badly about another brand. Compare features, not companies.',
      },
      {
        title: 'Store rules and grooming',
        body: 'Brand promoters represent Nova in every store.\n\n- Wear the blue Nova T-shirt, black trousers and your ID card where it can be seen.\n- Keep the demo phones clean and charged before the store opens.\n- Never promise a discount or gift that is not in the official offer.\n- Record every sale in the app before the end of your shift.\n- If a customer has a complaint you cannot solve, give them the care line: 16xxx (demo number).',
      },
    ],
    quiz: [
      { question: 'How big is the Nova X5 battery?', options: ['4000 mAh', '4500 mAh', '5000 mAh', '6000 mAh'], correct: 2 },
      { question: 'How long does the Nova X5 take to charge from 0 to 50%?', options: ['About 10 minutes', 'About 25 minutes', 'About 1 hour', 'About 2 hours'], correct: 1 },
      { question: 'What is the launch offer?', options: ['10% cashback', 'Free earbuds', 'Free phone cover', '3 years warranty'], correct: 1 },
      { question: 'What is the first step of a good pitch?', options: ['Tell the price', 'Greet the customer', 'Show the camera', 'Compare with other brands'], correct: 1 },
      { question: 'A customer says another brand is better. What should you do?', options: ['Say the other brand is bad', 'Ignore them', 'Listen, then compare features with facts', 'Offer an extra discount'], correct: 2 },
      { question: 'What must a promoter wear in the store?', options: ['Any formal shirt', 'Blue Nova T-shirt, black trousers and ID card', 'Store uniform only', 'Whatever is comfortable'], correct: 1 },
    ],
    exam: {
      enabled: true,
      task: 'A customer wants a phone that takes good photos and lasts all day. Record a 60 to 90 second pitch of the Nova X5 for this customer.',
      points: [
        'Greets the customer and introduces the Nova brand',
        'Mentions the 50 MP camera with night mode',
        'Mentions the 5000 mAh battery and fast charging',
        'States the price and the free earbuds offer',
        'Invites the customer to buy today',
      ],
      passMark: 70,
      showResults: true,
      language: 'en',
    },
  },
  {
    title: 'Customer service for brand promoters',
    description: 'How to greet, listen, handle doubts and close a sale politely. Works for any product. (Demo course.)',
    passMark: 60,
    lessons: [
      {
        title: 'Greeting and listening',
        body: 'The first 10 seconds decide if the customer stays.\n\n- Smile and say "Assalamu Alaikum" or "Good afternoon", then your name.\n- Ask an open question: "What are you looking for today?"\n- Listen without interrupting. Nod and repeat back what you heard.\n\nA customer who feels heard trusts you more than one who hears a long speech.',
      },
      {
        title: 'Handling doubts and complaints',
        body: 'Use the "Feel, Felt, Found" method.\n\n- Feel: "I understand how you feel."\n- Felt: "Many customers felt the same at first."\n- Found: "What they found is that the battery easily lasts a full day."\n\nStay calm, never argue, and never make promises outside the official offer.',
      },
      {
        title: 'Closing the sale',
        body: 'When the customer is interested, help them decide.\n\n- Sum up the two benefits that matter most to them.\n- Mention the current offer and when it ends.\n- Ask a simple closing question: "Shall I get a new box for you?"\n- If they say no, thank them and give a leaflet. A polite no today can be a yes next week.',
      },
    ],
    quiz: [
      { question: 'What kind of question should you ask first?', options: ['A yes/no question', 'An open question about their needs', 'A question about their budget only', 'No question, start the pitch'], correct: 1 },
      { question: 'What does "Feel, Felt, Found" help you do?', options: ['Close a sale', 'Handle a doubt politely', 'Greet a customer', 'Count stock'], correct: 1 },
      { question: 'The customer is angry. What should you avoid?', options: ['Listening', 'Staying calm', 'Arguing', 'Saying sorry for the trouble'], correct: 2 },
      { question: 'Which is a good closing question?', options: ['"Do you want to leave?"', '"Shall I get a new box for you?"', '"Why are you not buying?"', '"Can you come back later?"'], correct: 1 },
      { question: 'A customer says no. What next?', options: ['Keep pushing', 'Thank them and give a leaflet', 'Offer your own discount', 'Walk away silently'], correct: 1 },
    ],
    exam: {
      enabled: true,
      task: 'A customer says: "This is too expensive, I will buy something cheaper." Record how you answer them in 60 to 90 seconds.',
      points: [
        'Stays polite and shows understanding of the concern',
        'Uses the Feel, Felt, Found method or similar',
        'Explains the value with at least two facts',
        'Mentions the current offer',
        'Ends with a clear closing question',
      ],
      passMark: 60,
      showResults: true,
    },
  },
];

const scripts = [
  {
    title: 'Nova X5 pitch (English)',
    language: 'en',
    active: true,
    text: 'Good afternoon! I am from Nova. Are you looking for a new phone today? Let me show you the Nova X5. It has a 50 megapixel camera with night mode, so your photos look sharp even in the evening. The 5000 mAh battery lasts the whole day, and with 33 watt fast charging you get fifty percent in about twenty five minutes. You also get a bright 6.6 inch AMOLED display and two years of official warranty. The price is 24,999 Taka, and right now you get free earbuds with every purchase. Would you like to try the camera yourself?',
    keywords: ['Nova X5', '50 megapixel', '5000 mAh', 'fast charging', '24,999', 'free earbuds'],
    keyPoints: ['Greet and introduce Nova', 'Camera with night mode', 'Battery and fast charging', 'Price and free earbuds offer', 'Invite to try or buy'],
  },
  {
    title: 'Zesto নুডলস পিচ (Bangla)',
    language: 'bn',
    active: true,
    text: 'আসসালামু আলাইকুম! আমি Zesto নুডলস থেকে এসেছি। আপনি কি মাত্র দুই মিনিটে মজার নাস্তা চান? Zesto নুডলস তৈরি হয় খাঁটি গমের আটা দিয়ে, আর এতে আছে দেশি মশলার স্বাদ। বাচ্চা থেকে বড়, সবাই পছন্দ করে। এখন চারটা প্যাক কিনলে একটা প্যাক একদম ফ্রি। আজকেই একবার চেখে দেখবেন?',
    keywords: ['Zesto', 'দুই মিনিটে', 'দেশি মশলা', 'একটা প্যাক ফ্রি'],
    keyPoints: ['সালাম দিয়ে ব্র্যান্ডের নাম বলা', 'দুই মিনিটে রান্না', 'দেশি মশলার স্বাদ', 'চারটা কিনলে একটা ফ্রি অফার', 'আজকেই কিনতে বলা'],
  },
];

// courseTitle links an exam to a course by its title (filled in with the real id below)
const tests = [
  {
    title: 'Nova X5 certification exam',
    description: 'Final exam after the Nova X5 course: 5 quick questions, 1 short written answer and 1 video pitch. (Demo.)',
    courseTitle: 'Nova X5 smartphone: product basics',
    active: true,
    passMark: 60,
    maxAttempts: 3,
    showResults: 'full',
    questions: [
      { type: 'mcq', prompt: 'What is the main camera of the Nova X5?', options: ['12 MP', '48 MP', '50 MP', '108 MP'], correct: 2, marks: 1 },
      { type: 'mcq', prompt: 'How long is the official warranty?', options: ['6 months', '1 year', '2 years', '3 years'], correct: 2, marks: 1 },
      { type: 'mcq', prompt: 'Until when is the free earbuds offer?', options: ['31 December', '31 January', '28 February', 'No end date'], correct: 1, marks: 1 },
      { type: 'mcq', prompt: 'What is the demo price of the Nova X5?', options: ['19,999 Taka', '22,499 Taka', '24,999 Taka', '29,999 Taka'], correct: 2, marks: 1 },
      { type: 'mcq', prompt: 'A customer asks for a discount that is not in the offer. You should:', options: ['Give it to make the sale', 'Politely explain the official offer', 'Ask the shop owner to give it', 'Promise it next month'], correct: 1, marks: 1 },
      {
        type: 'written',
        prompt: 'A student says: "I only care about battery life." In 3 to 4 sentences, write what you would tell them about the Nova X5.',
        marks: 5,
        modelAnswer: 'The Nova X5 has a 5000 mAh battery that easily lasts a full day of classes, social media and videos. When it runs low, 33 W fast charging gives you 50% in about 25 minutes. The AMOLED display also uses less power. And right now you get free earbuds with it.',
        keyPoints: ['5000 mAh lasts a full day', '33 W fast charging, 50% in about 25 minutes', 'Mentions the offer or invites to buy'],
      },
      {
        type: 'video',
        prompt: 'Record a 60 to 90 second pitch of the Nova X5 to a customer who wants good photos and long battery life. Look at the camera and speak as if the customer is in front of you.',
        marks: 10,
        referenceScript: 'Good afternoon! I am from Nova. Let me show you the Nova X5. It has a 50 megapixel camera with night mode for sharp photos even in the evening, and a 5000 mAh battery that lasts all day, with 33 watt fast charging. It costs 24,999 Taka and right now you get free earbuds. Would you like to try the camera?',
        keyPoints: ['Greets and introduces Nova', '50 MP camera with night mode', '5000 mAh battery and fast charging', 'Price and free earbuds offer', 'Invites the customer to try or buy'],
        keywords: ['Nova X5', 'night mode', '5000 mAh', 'fast charging', 'free earbuds'],
        bannedWords: ['cheap', 'guaranteed discount', 'better than Samsung'],
      },
    ],
  },
  {
    title: 'Customer service check',
    description: 'Short exam on greeting, handling doubts and closing. 4 quick questions, 1 written answer and 1 video. (Demo.)',
    courseTitle: 'Customer service for brand promoters',
    active: true,
    passMark: 60,
    maxAttempts: 3,
    showResults: 'full',
    questions: [
      { type: 'mcq', prompt: 'Which question opens a conversation best?', options: ['"Do you want this phone?"', '"What are you looking for today?"', '"Are you buying or just looking?"', '"Do you have money?"'], correct: 1, marks: 1 },
      { type: 'mcq', prompt: 'In "Feel, Felt, Found", what does "Found" share?', options: ['The price', 'What other customers discovered', 'Your own feelings', 'A complaint'], correct: 1, marks: 1 },
      { type: 'mcq', prompt: 'A customer is angry about a late delivery. First you should:', options: ['Explain it was not your fault', 'Listen and say you understand', 'Call your manager immediately', 'Offer a free product'], correct: 1, marks: 1 },
      { type: 'mcq', prompt: 'After a customer says no, you should:', options: ['Try again three times', 'Thank them and give a leaflet', 'Ignore them', 'Lower the price yourself'], correct: 1, marks: 1 },
      {
        type: 'written',
        prompt: 'A customer says: "I saw the same thing cheaper online." Write your answer in 3 to 4 sentences using Feel, Felt, Found.',
        marks: 5,
        modelAnswer: 'I understand how you feel, nobody wants to pay more. Many customers felt the same at first. What they found is that buying here gives them the official 2 year warranty, free screen replacement and help from us if anything goes wrong, plus today\'s free earbuds offer.',
        keyPoints: ['Shows understanding (Feel)', 'Others felt the same (Felt)', 'Gives facts about value (Found)', 'Mentions warranty, service or offer'],
      },
      {
        type: 'video',
        prompt: 'A customer says: "This is too expensive." Record how you answer them in 60 to 90 seconds.',
        marks: 10,
        referenceScript: 'I completely understand, it is an important purchase. Many of our customers felt the same at first. What they found is that the phone lasts much longer, comes with two years of official warranty and free screen replacement, and right now you also get free earbuds. Shall I show you the camera so you can see the difference yourself?',
        keyPoints: ['Polite and understanding', 'Feel, Felt, Found or similar', 'At least two facts about value', 'Mentions the current offer', 'Ends with a closing question'],
        keywords: ['understand', 'warranty', 'free earbuds'],
        bannedWords: ['cheap', 'you cannot afford'],
      },
    ],
  },
];

// ---------------------------------------------------------------- API helpers

let cookie = '';

async function api(method, path, body) {
  const res = await fetch(BASE + '/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : undefined; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && (Array.isArray(data.message) ? data.message.join('; ') : data.message)) || text || res.statusText;
    throw new Error(`${method} ${path} failed (${res.status}): ${msg}`);
  }
  return data;
}

const sameTitle = (list, title) => list.some((x) => (x.title || '').trim().toLowerCase() === title.trim().toLowerCase());

// ---------------------------------------------------------------- run

async function main() {
  console.log(`Logging in to ${BASE} ...`);
  await api('POST', '/admin/login', { password: PASSWORD });
  if (!cookie) throw new Error('Logged in, but the server did not send a login cookie.');

  // Courses: create (hidden), then save the full content and show it
  const existingCourses = await api('GET', '/admin/courses');
  const courseIds = new Map(existingCourses.map((c) => [c.title.trim().toLowerCase(), c.id]));
  for (const c of courses) {
    if (sameTitle(existingCourses, c.title)) { console.log(`- Course already there, skipped: ${c.title}`); continue; }
    const created = await api('POST', '/admin/courses', { title: c.title, description: c.description });
    await api('PUT', `/admin/courses/${created.id}`, { ...c, active: true });
    courseIds.set(c.title.trim().toLowerCase(), created.id);
    console.log(`+ Course: ${c.title} (${c.lessons.length} lessons, ${c.quiz.length} quiz questions, spoken exam)`);
  }

  // Scripts for the recording page
  const existingScripts = await api('GET', '/admin/scripts');
  for (const s of scripts) {
    if (sameTitle(existingScripts, s.title)) { console.log(`- Script already there, skipped: ${s.title}`); continue; }
    await api('POST', '/admin/scripts', s);
    console.log(`+ Script: ${s.title}`);
  }

  // Standalone exams, linked to their course
  const existingTests = await api('GET', '/admin/tests');
  for (const { courseTitle, ...t } of tests) {
    if (sameTitle(existingTests, t.title)) { console.log(`- Exam already there, skipped: ${t.title}`); continue; }
    const courseId = courseIds.get(courseTitle.trim().toLowerCase());
    await api('POST', '/admin/tests', { ...t, courseId });
    console.log(`+ Exam: ${t.title} (${t.questions.length} questions)`);
  }

  console.log(`\nDone. Open ${BASE}/admin to see them.`);
}

main().catch((e) => {
  console.error('\n' + e.message);
  process.exit(1);
});
