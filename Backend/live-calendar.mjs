// Derive calendar dates from existing network metadata. Do not send the
// network address, city, country or time zone to either model.
const christmasMarkets = new Set(("US CA GB IE AU NZ ZA PH SG CN HK TW JP KR MX BR AR CL CO PE " +
  "AT BE CH DE DK ES FI FR IT NL NO PL PT SE CZ GR HU HR RO SK SI LU IS MT PR CR").split(" "));

function occasion(country, month, day, weekday) {
  if (!/^[A-Z]{2}$/.test(country || '')) return '';
  if (month === 1 && day === 1) return "New Year's Day";
  if (month === 12 && day === 31) return "New Year's Eve";
  if (christmasMarkets.has(country) && month === 12) {
    if (day === 24) return "Christmas Eve";
    if (day === 25) return "Christmas Day";
  }
  if (country === "US") {
    if (month === 7 && day === 4) return "Fourth of July";
    if (month === 11 && weekday === 4 && day >= 22 && day <= 28) return "Thanksgiving";
  }
  if (country === "CA") {
    if (month === 7 && day === 1) return "Canada Day";
    if (month === 10 && weekday === 1 && day >= 8 && day <= 14) return "Thanksgiving";
  }
  return "";
}

export function localCalendar(user, now = new Date()) {
  if (user?.networkLookupStatus !== "complete") return null;
  const zone = user.networkTimezone;
  if (typeof zone !== "string" || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2}$/.test(zone) ||
      zone.startsWith("Etc/") || zone.length > 80) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "long"
    }).formatToParts(now);
    const {year,month,day,weekday} = Object.fromEntries(parts.map(p=>[p.type,p.value]));
    const date = [year,month,day].join("-");
    const holiday = occasion(user.networkCountryCode, +month, +day, new Date(date+"T00:00:00Z").getUTCDay());
    return { date, weekday, holiday };
  } catch {
    return null;
  }
}

function simpleGreeting(text, speaker) {
  const normalize = str => String(str || "").normalize("NFKC").toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu," ").trim();
  let words = normalize(text);
  const name = normalize(speaker);
  if (name && words.endsWith(" "+name)) words = words.slice(0,-name.length).trim();
  return /^(?:(?:ok |okay )?(?:hi+|hey+|hello+|hiya|howdy|yo|hey hey|hello hello|good morning|good afternoon|good evening|i m back|im back)(?: there| guys| everyone| everybody| chat| all| friends| y all| yall| team)?|你好呀?|嗨|哈喽|哈啰|哈囉|大家好|你们好|你們好|早上好|晚上好|我回来了|hola(?: a todos)?|buenos días|bonjour|salut|hallo|guten tag|ciao|olá|oi|こんにちは|こんばんは|안녕하세요|привет|مرحبا|नमस्ते)$/u.test(words);
}

// A holiday is an opportunity to greet, never a reason to interrupt a topic.
// Reserve synchronously before an async provider call so simultaneous requests
// cannot both initiate a welcome. A failed call releases its reservation.
const pending = new WeakSet();
export function beginCalendarTurn(user, body, history, now = new Date()) {
  if (body.interactionType === "system_opening") return null;
  const calendar = localCalendar(user,now);
  if (!calendar) return null;
  const {date,weekday,holiday} = calendar;
  const greet = Boolean(holiday && !pending.has(user) && user.liveGreetingDate !== date &&
    !history.some(turn => turn.role === "user" || /christmas|new year|thanksgiving|canada day|fourth of july|平安夜|圣诞|聖誕|新年/i.test(turn.content)) && !body.frameJPEG &&
    simpleGreeting(body.text,body.listener?.name));
  const context = "Approximate local calendar: " + weekday + ", " + date +
    ". Respect the host's correction. Do not infer location, beliefs or plans.";
  const guidance = greet
    ? "The host just said hello. It is " + holiday + ". Respond with one warm, short " +
      "wish naming this occasion naturally in the required reply language. Match their goal and leave room to talk. " +
      "Skip another introduction, their name and any sales pitch. No forced question. Do not assume they celebrate."
    : "Use this date only when relevant. Do not initiate holiday small talk." +
      (holiday && /what.+(day|date)|holiday|celebrat|festiv|今天.{0,6}(几|什么|啥|幾|什麼)|节日|節日|何の日|祝日|festivo|fête|feiertag|festività|feriado|공휴일/i.test(String(body.text || ""))
        ? " If asked about today's occasion, " + holiday + " is a local observance." : "");
  if (greet) pending.add(user);
  return {
    prompt: context + "\n" + guidance,
    finish(success) {
      if (!greet) return;
      pending.delete(user);
      if (success) user.liveGreetingDate = date;
    }
  };
}
