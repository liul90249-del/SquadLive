// Derive calendar dates from existing network metadata. Do not send the
// network address, city, country or time zone to either model.
const christmasMarkets = new Set(("US CA GB IE AU NZ ZA PH SG CN HK TW JP KR MX BR AR CL CO PE " +
  "AT BE CH DE DK ES FI FR IT NL NO PL PT SE CZ GR HU HR RO SK SI LU IS MT PR CR").split(" "));

// Product allowlists, not assumptions about an individual host's traditions.
const halloweenMarkets = new Set("US CA GB IE AU NZ PH JP DE FR ES IT DK SE NL SG HK TW".split(" "));
const valentineMarkets = new Set("US CA GB IE AU NZ ZA PH SG CN HK TW JP KR MX AR CL PE AT BE CH DE DK ES FI FR IT NL NO PL PT SE".split(" "));

function occasion(country, month, day, weekday) {
  if (!/^[A-Z]{2}$/.test(country || '')) return '';
  if (month === 2 && day === 14 && valentineMarkets.has(country)) return "Valentine's Day";
  if (month === 10 && day === 31 && halloweenMarkets.has(country)) return "Halloween";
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
      timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "long", hour: "2-digit", hourCycle: "h23"
    }).formatToParts(now);
    const {year,month,day,weekday,hour} = Object.fromEntries(parts.map(p=>[p.type,p.value]));
    const date = [year,month,day].join("-");
    const holiday = occasion(user.networkCountryCode, +month, +day, new Date(date+"T00:00:00Z").getUTCDay());
    const period = +hour >= 5 && +hour < 12 ? "morning" : +hour >= 17 && +hour < 22 ? "evening" : "";
    return { date, weekday, holiday, period };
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
  return /^(?:(?:ok |okay )?(?:hi+|hey+|hello+|hiya|howdy|yo|hey hey|hello hello|what s up|whats up|what up|morning|evening|good morning|good afternoon|good evening|i m back|im back)(?: there| guys| everyone| everybody| chat| all| friends| y all| yall| team)?|你好呀?|嗨|哈喽|哈啰|哈囉|大家好|你们好|你們好|早|早啊|早安|早上好|晚上好|晚上好呀|我回来了|hola(?: a todos)?|buenos días|buenas noches|bonjour|bonsoir|salut|hallo|guten tag|guten morgen|guten abend|ciao|buongiorno|buonasera|olá|oi|bom dia|boa noite|おはよう(?:ございます)?|こんにちは|こんばんは|안녕하세요|привет|доброе утро|добрый вечер|مرحبا|صباح الخير|مساء الخير|नमस्ते)$/u.test(words);
}

function welcomeGuidance(holiday, period) {
  const intro = "The host just said hello. ";
  const style = " Use their reply language and match their goal. One short line. Skip names, introductions, sales pitches and forced questions.";
  if (!holiday) {
    return intro + "Offer a relaxed " + period + " greeting. Follow their own time cue if it differs. Do not assume their routine or say goodbye." + style;
  }
  let tone = " Do not assume they celebrate.";
  if (holiday === "Valentine's Day") tone = " Keep it about kindness or friendship, never romance or relationship status.";
  if (holiday === "Halloween") tone = " Keep it playful, gentle and suitable for everyone. Don't assume a costume.";
  return intro + "It is " + holiday + ". Offer a warm wish naming the occasion naturally." + tone + style;
}

// One holiday welcome per day. On ordinary days allow one morning and one evening.
// A holiday never stacks with a time greeting or interrupts a topic.
// Reserve synchronously before an async provider call so simultaneous requests
// cannot both initiate a welcome. A failed call releases its reservation.
const pending = new WeakSet();
export function beginCalendarTurn(user, body, history, now = new Date()) {
  if (body.interactionType === "system_opening") return null;
  const calendar = localCalendar(user,now);
  if (!calendar) return null;
  const {date,weekday,holiday,period} = calendar;
  const lastKey = holiday ? "liveGreetingDate" : period === "morning" ? "liveMorningDate" : "liveEveningDate";
  const alreadyWelcomed = history.some(turn => turn.role === "user" ||
    /happy birthday|生日快乐|生日快樂|christmas|new year|thanksgiving|canada day|fourth of july|halloween|valentine|good morning|good evening|平安夜|圣诞|聖誕|新年|万圣|萬聖|情人节|情人節|早上好|晚上好/i.test(turn.content));
  const greet = Boolean((holiday || period) && /^[A-Z]{2}$/.test(user.networkCountryCode) &&
    !pending.has(user) && user[lastKey] !== date &&
    user.liveGreetingDate !== date && !alreadyWelcomed && !body.frameJPEG &&
    simpleGreeting(body.text,body.listener?.name));
  const context = "Approximate local calendar: " + weekday + ", " + date +
    ". Respect the host's correction. Do not infer location, beliefs or plans.";
  const guidance = greet
    ? welcomeGuidance(holiday, period)
    : "Use this date only when relevant. Do not initiate holiday small talk." +
      (holiday && /what.+(day|date)|holiday|celebrat|festiv|今天.{0,6}(几|什么|啥|幾|什麼)|节日|節日|何の日|祝日|festivo|fête|feiertag|festività|feriado|공휴일/i.test(String(body.text || ""))
        ? " If asked about today's occasion, " + holiday + " is a local observance." : "");
  if (greet) pending.add(user);
  return {
    prompt: context + "\n" + guidance,
    finish(success) {
      if (!greet) return;
      pending.delete(user);
      if (success) user[lastKey] = date;
    }
  };
}
