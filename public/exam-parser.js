'use strict';

// Exam schedule OCR block parser (table mode + mobile card mode + date-header grouped mode).
// Zero DOM dependency so it runs both in browser and in Node.js unit tests.
(function (root) {
  const pad2 = n => String(n).padStart(2, '0');

  function validIsoDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const t = Date.parse(iso + 'T12:00:00Z');
    if (!Number.isFinite(t)) return false;
    return new Date(t).toISOString().slice(0, 10) === iso;
  }

  function daysBetween(a, b) {
    return Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000);
  }

  function toHalfWidth(str) {
    return String(str || '')
      .replace(/[\uFF01-\uFF5E]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/\u3000/g, ' ')
      .replace(/[：]/g, ':')
      .replace(/[（]/g, '(')
      .replace(/[）]/g, ')')
      .replace(/[【\[]/g, '[')
      .replace(/[】\]]/g, ']')
      .trim();
  }

  function cleanSafeText(str, maxLen = 40) {
    return String(str || '')
      .replace(/[<>&]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function toMins(hhmm) {
    if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  // Normalize common OCR typos only inside numeric date/time fragments.
  function fixNumericFragment(s) {
    return toHalfWidth(s)
      .replace(/(?<=\d)[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[Oo](?=[:：\-/年.月日])/g, '0')
      .replace(/(?<=[:：\-/年.月])[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[lI|](?=\d)/g, '1');
  }

  // Detect academic year banner such as "2026-2027学年第一学期" or "2026-2027(1)".
  function extractTermHint(allText) {
    const t = toHalfWidth(allText);
    const m = t.match(/(20\d{2})\s*[-—–~/至]\s*(20\d{2})\s*(?:学年)?\s*(?:第?\s*([12一二春夏秋冬])\s*学期|\(([12])\))?/);
    if (m) {
      const y1 = Number(m[1]);
      const y2 = Number(m[2]);
      const termRaw = m[3] || m[4] || '';
      if (y2 === y1 + 1) {
        const term = /[1一秋冬]/.test(termRaw) ? 1 : /[2二春夏]/.test(termRaw) ? 2 : 0;
        return { startYear: y1, endYear: y2, term };
      }
    }
    const single = t.match(/(20\d{2})\s*年?\s*(秋|冬|春|夏)季?学期/);
    if (single) {
      const y = Number(single[1]);
      return { startYear: y, endYear: y + 1, term: /[秋冬]/.test(single[2]) ? 1 : 2 };
    }
    return null;
  }

  // Remove academic-year strings like "2026-2027-1" or "2026-2027学年" so they are never misparsed as dates.
  function stripTermTokens(text) {
    return toHalfWidth(text)
      .replace(/\(?\s*20\d{2}\s*[-—–~/]\s*20\d{2}(?:\s*[-—–]\s*[12])?\s*\)?/g, ' ')
      .replace(/20\d{2}\s*学年(?:第[一二12]学期)?/g, ' ');
  }

  // Infer year when screenshot only gives month + day (e.g., "12月29日", "1月7日", "12.29").
  function inferYear(month, day, baseDate, termHint, explicitYears) {
    const base = validIsoDate(baseDate) ? baseDate : new Date().toISOString().slice(0, 10);
    const baseYear = Number(base.slice(0, 4));

    if (termHint) {
      if (termHint.term === 1) {
        const y = month >= 8 ? termHint.startYear : termHint.endYear;
        const iso = `${y}-${pad2(month)}-${pad2(day)}`;
        if (validIsoDate(iso)) return { date: iso, yearInferred: true };
      } else if (termHint.term === 2) {
        const y = month >= 2 && month <= 8 ? termHint.endYear : termHint.startYear;
        const iso = `${y}-${pad2(month)}-${pad2(day)}`;
        if (validIsoDate(iso)) return { date: iso, yearInferred: true };
      }
    }

    const candidates = [baseYear, baseYear + 1, baseYear - 1]
      .concat(explicitYears || [])
      .filter((v, i, a) => a.indexOf(v) === i)
      .map(y => `${y}-${pad2(month)}-${pad2(day)}`)
      .filter(validIsoDate)
      .map(iso => ({ iso, diff: daysBetween(iso, base) }));

    if (!candidates.length) return null;

    // Prefer upcoming dates within [0, 240] days of baseDate (handles Dec -> Jan cross-year naturally).
    const upcoming = candidates.filter(c => c.diff >= 0 && c.diff <= 240).sort((a, b) => a.diff - b.diff);
    if (upcoming.length) return { date: upcoming[0].iso, yearInferred: true };

    // Otherwise allow slightly recent dates [-30, -1] (e.g., review started after an earlier exam in table).
    const recent = candidates.filter(c => c.diff >= -30 && c.diff < 0).sort((a, b) => b.diff - a.diff);
    if (recent.length) return { date: recent[0].iso, yearInferred: true };

    // Fallback: closest calendar date to baseDate.
    candidates.sort((a, b) => Math.abs(a.diff) - Math.abs(b.diff));
    return { date: candidates[0].iso, yearInferred: true };
  }

  function parseDateFromText(rawText, options = {}) {
    const cleaned = fixNumericFragment(stripTermTokens(rawText));
    const { baseDate, termHint, explicitYears, allowLooseDot = false } = options;

    // 1. Full YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD / YYYY年MM月DD日
    const fullRe = /(?:^|[^\d])(20\d{2})\s*(?:[-—–/.]|年)\s*(1[0-2]|0?[1-9])\s*(?:[-—–/.]|月)\s*(3[01]|[12]\d|0?[1-9])\s*[日号]?(?!\d)/;
    let m = cleaned.match(fullRe);
    if (m) {
      const iso = `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
      if (validIsoDate(iso)) {
        return { date: iso, yearInferred: false, matched: m[0].trim() };
      }
    }

    // 2. Month + Day in Chinese: "12月29日", "1月7日", "12月29号"
    const cnMdRe = /(?:^|[^\d])(1[0-2]|0?[1-9])\s*月\s*(3[01]|[12]\d|0?[1-9])\s*[日号]?(?!\d)/;
    m = cleaned.match(cnMdRe);
    if (m) {
      const inf = inferYear(Number(m[1]), Number(m[2]), baseDate, termHint, explicitYears);
      if (inf) return { ...inf, matched: m[0].trim() };
    }

    // 3. Numeric short date: "12-29", "12/29", "12.29", "01.07"
    // Guard against credits like "3.0" / "3.5" / "4.0" and time ranges like "08:30-10:30" and room codes like "3-205".
    const strippedTimes = cleaned.replace(/\d{1,2}\s*:\s*\d{2}/g, ' ');
    const shortRe = /(?:^|[^\d:])(1[0-2]|0?[1-9])\s*([./-])\s*(3[01]|[12]\d|0?[1-9])(?![\d:]|\s*(?:学分|分|小时|节|周))/g;
    let sm;
    while ((sm = shortRe.exec(strippedTimes)) !== null) {
      const month = Number(sm[1]);
      const sep = sm[2];
      const dayStr = sm[3];
      const day = Number(dayStr);
      if (sep === '.') {
        // Avoid GPA / credit floats like "3.5", "4.0", "2.5" unless explicitly in date column or day is 2 digits (>=10 or 0-padded).
        const looksFloat = dayStr.length === 1 && (day === 0 || day === 5);
        if (looksFloat && !allowLooseDot) continue;
        if (dayStr.length === 1 && !allowLooseDot && !/周[一二三四五六日天]|星期|\d{1,2}:\d{2}/.test(cleaned)) continue;
      }
      if (sep === '-') {
        // Avoid "1-16周" or "第1-2节"
        const after = strippedTimes.slice(sm.index + sm[0].length, sm.index + sm[0].length + 4);
        const before = strippedTimes.slice(Math.max(0, sm.index - 3), sm.index);
        if (/^[周节栋楼教号]/.test(after) || /[A-Za-z第教楼]$/.test(before)) continue;
      }
      const inf = inferYear(month, day, baseDate, termHint, explicitYears);
      if (inf) return { ...inf, matched: sm[0].trim() };
    }

    return null;
  }

  function applyPeriodHour(hour, period) {
    if (hour < 0 || hour > 23) return null;
    if (!period) return hour;
    if (/下午|午后/.test(period)) {
      return hour >= 1 && hour <= 11 ? hour + 12 : hour;
    }
    if (/晚上|晚间|夜/.test(period)) {
      return hour >= 1 && hour <= 11 ? hour + 12 : hour;
    }
    if (/中午/.test(period)) {
      return hour >= 1 && hour <= 5 ? hour + 12 : hour;
    }
    if (/上午|早上|早/.test(period)) {
      return hour === 12 ? 0 : hour;
    }
    return hour;
  }

  function parseTimeFromText(rawText) {
    const cleaned = fixNumericFragment(rawText)
      // Normalize Chinese clock like "上午8点30分" / "下午1点半" / "晚上7点"
      .replace(/(上午|下午|晚上|晚间|中午|早上)?\s*(\d{1,2})\s*[点时]\s*半/g, '$1$2:30')
      .replace(/(上午|下午|晚上|晚间|中午|早上)?\s*(\d{1,2})\s*[点时]\s*(\d{1,2})\s*分?/g, (_, p, h, m) => `${p || ''}${h}:${pad2(m)}`)
      .replace(/(上午|下午|晚上|晚间|中午|早上)?\s*(\d{1,2})\s*[点时](?!\d)/g, '$1$2:00');

    // 1. Time range: "08:30-10:30", "13:00—15:00", "18:30至20:30", "下午1:00-3:00"
    const rangeRe = /(上午|下午|晚上|晚间|中午|早上)?\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*00)?\s*(?:[-—–~～至到]+)\s*(上午|下午|晚上|晚间|中午|早上)?\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*00)?/;
    let m = cleaned.match(rangeRe);
    if (m) {
      const p1 = m[1] || '';
      const h1 = applyPeriodHour(Number(m[2]), p1);
      const m1 = Number(m[3]);
      const p2 = m[4] || '';
      let h2 = applyPeriodHour(Number(m[5]), p2 || (Number(m[5]) < 12 && p1 && /下午|晚上|晚间/.test(p1) ? p1 : ''));
      const m2 = Number(m[6]);
      if (h1 != null && h2 != null) {
        if (!p2 && h2 < h1 && h2 + 12 <= 23 && h1 >= 12) h2 += 12;
        const startTime = `${pad2(h1)}:${pad2(m1)}`;
        const endTime = `${pad2(h2)}:${pad2(m2)}`;
        const diff = (h2 * 60 + m2) - (h1 * 60 + m1);
        if (diff >= 15 && diff <= 480) {
          return { startTime, endTime, duration: diff, matched: m[0].trim() };
        }
        return { startTime, endTime: '', duration: null, matched: m[0].trim() };
      }
    }

    // 2. Single start time: "上午8:30", "下午1:00", "08:30"
    const singleRe = /(上午|下午|晚上|晚间|中午|早上)?\s*([01]?\d|2[0-3])\s*:\s*([0-5]\d)(?:\s*:\s*00)?(?!\d)/;
    m = cleaned.match(singleRe);
    if (m) {
      const h = applyPeriodHour(Number(m[2]), m[1] || '');
      const min = Number(m[3]);
      if (h != null) {
        return { startTime: `${pad2(h)}:${pad2(min)}`, endTime: '', duration: null, matched: m[0].trim() };
      }
    }

    return null;
  }

  function extractMode(text) {
    const t = toHalfWidth(text);
    if (/半开卷/.test(t)) return '半开卷';
    if (/开卷/.test(t)) return '开卷';
    if (/闭卷/.test(t)) return '闭卷';
    if (/机考|上机/.test(t)) return '机考';
    if (/口试|面试/.test(t)) return '口试';
    return '';
  }

  function stripMode(text) {
    return String(text || '').replace(/[(\[（【]?\s*(?:半开卷|开卷|闭卷|机考|上机考试?|口试|笔试|正常考试?|期末考试?|补考|缓考)\s*[)\]）】]?/g, ' ').trim();
  }

  // Classify table header columns.
  const HEADER_RULES = [
    { key: 'course', re: /^(?:课程名称|课程名|考试科目|科目名称|科目|课程|考试课程|课程标题)$/ },
    { key: 'datetime', re: /^(?:考试时间|考试日期时间|日期时间|时间安排|考试场次|场次时间|开考时间)$/ },
    { key: 'date', re: /^(?:考试日期|日期|考期)$/ },
    { key: 'time', re: /^(?:时间|时间段|具体时间|考试时段|节次时间|起止时间)$/ },
    { key: 'location', re: /^(?:考试地点|考场|考场名称|教室|考试教室|地点|教学楼|上课地点|考试场地)$/ },
    { key: 'mode', re: /^(?:考核方式|考试方式|考试形式|考查方式|开闭卷|方式|形式)$/ },
    { key: 'seat', re: /^(?:座位号|座号|考场座号)$/ },
    { key: 'note', re: /^(?:备注|考试备注|说明|注意事项)$/ },
    { key: 'ignore', re: /^(?:序号|编号|学号|姓名|学生姓名|课程代码|课程编号|课号|选课课号|教学班|班号|班级|行政班|任课教师|教师|主考教师|监考|监考教师|学分|学时|课程性质|性质|修读性质|学院|开课学院|开课单位|年级|专业|人数|状态|考试状态|考试类型|考试批次|批次|操作|学年|学期|学年学期|校区|周次|星期|节次|准考证号|身份证号)$/ },
  ];

  function classifyHeaderCell(text) {
    const t = toHalfWidth(text).replace(/\s+/g, '').replace(/[*#()（）:：]/g, '');
    if (!t || t.length > 14) return null;
    for (const rule of HEADER_RULES) {
      if (rule.re.test(t)) return rule.key;
    }
    // Partial match fallbacks for longer column titles like "考试时间(北京时间)" or "课程名称及代码"
    if (/课程名|考试科目|科目名/.test(t)) return 'course';
    if (/考试时间|考试场次/.test(t)) return 'datetime';
    if (/考试日期/.test(t)) return 'date';
    if (/考试地点|考场名称|考试教室/.test(t)) return 'location';
    if (/考核方式|考试形式|开闭卷/.test(t)) return 'mode';
    if (/座位号|座号/.test(t)) return 'seat';
    if (/备注/.test(t)) return 'note';
    if (/课程代码|课程编号|选课课号|任课教师|学号|学生姓名|开课学院/.test(t)) return 'ignore';
    return null;
  }

  function isNoiseText(text) {
    const t = toHalfWidth(text).trim();
    if (!t) return true;
    // Pure row numbers or watermark numeric fragments (e.g. "1", "202", "20261", "20270106", "20261214160127")
    if (/^\d{1,2}\.?$/.test(t)) return true;
    if (/^\d{3,}$/.test(t)) return true;
    // Course codes like "MATH1001", "CS204", "08120010", "GE-102", "A010234"
    if (/^[A-Za-z]{1,6}[-_.]?\d{2,}[A-Za-z0-9\-_]*$/.test(t)) return true;
    if (/^\d{4,}[A-Za-z0-9\-_]*$/.test(t)) return true;
    // Credits / GPA
    if (/^\d(?:\.\d)?\s*学?分?$/.test(t)) return true;
    // Browser address bar / URLs / domains / phone keyboard / chat app chrome
    if (/(?:not\s*secure|https?:\/\/|\.edu\.cn|\.com|\.cn\b|send\s*a\s*message|astra\s*max)/i.test(t)) return true;
    if (/^(?:刷码出站|支\s*刷码出站|123\s*拼|[a-zA-Z](?:\s+[a-zA-Z]){1,10}|[\u4e00-\u9fa5](?:\s+[\u4e00-\u9fa5]){3,})$/.test(t)) return true;
    // Generic key-value metadata lines whose value is purely a course code / ID (even if first char misread e.g. "果程代码: 203010040-03")
    if (/^[\u4e00-\u9fa5]{2,6}\s*[:：]\s*[A-Za-z0-9\-_.\s]{4,}(?:\s+[\u4e00-\u9fa5·•.]{1,2})?$/.test(t) && !/^(?:考试地点|考场|教室|地点|考试时间|考试日期|时间|日期|座位号?|座号)/.test(t)) return true;
    // Common UI chrome / metadata / labels
    if (/^(?:必修|选修|限选|任选|公选|通识|专业必修|专业选修|公共必修|正常|正常考试|期末|期末考试|已安排|未开始|已完成|查看|详情|打印|导出|查询|返回|首页|我的考试|考试安排|考试日程|考试查询|考试时间轴|时间轴模式|日历模式|全部学期|当前学期|准考证|待考|闭卷|开卷|半开卷|机考|笔试|5G|4G|Wi-?Fi|\d{1,3}%)$/i.test(t)) return true;
    if (/^(?:o\s*)?(?:考试时间轴|选择显示风格|时间轴模式|日历模式)/.test(t)) return true;
    if (/^(?:学号|姓名|学院|专业|班级|年级|校区|当前用户|欢迎|共\s*\d+\s*[门条场]|第\s*\d+\s*页|合计|总计|打印时间|教务系统|教务处|学生端|考试名称|考试类型|考试批次|准考证号|考试提示信息|考试说明|[课果]程代码|课程编号|选课课号|课号|考试周次|周次|任课教师|授课教师|开课学院|教学班)/.test(t)) return true;
    if (/^20\d{2}\s*[-—–~/]\s*20\d{2}/.test(t) && /学年|学期/.test(t)) return true;
    if (/^(?:第?\d{1,2}周)?\s*(?:星期|周)[一二三四五六日天]$/.test(t)) return true;
    if (/^(?:座位号?|座号)\s*[:：]?\s*\d{1,3}号?$/.test(t)) return true;
    return false;
  }

  function looksLikeLocation(text) {
    const t = toHalfWidth(text).trim();
    if (!t || t.length > 36) return false;
    // Course codes like "CS201", "MATH1001", "ENG102" are NOT classroom locations.
    if (/^[A-Za-z]{2,6}[-_.]?\d{2,}[A-Za-z0-9\-_]*$/.test(t)) return false;
    if (/(?:教学楼|教[一二三四五六七八九十\d]|一教|二教|三教|四教|五教|六教|逸夫|博学|明德|致远|厚德|知行|理科楼|文科楼|实验楼|综合楼|主楼|信息楼|工程楼|化工楼|化学楼|物理楼|数学楼|外语楼|经管楼|图书馆|体育馆|阶梯教室|阶\d|机房|实训室|教室|报告厅|礼堂|考场|[东西南北中]区|^[A-Za-z]\d{3,4}$|^[A-Za-z]\d{1,2}[-—]\d{2,4}$|\d+号楼|\d+楼\d+|楼\s*[A-Za-z]?\d{2,4})/.test(t)) {
      // Make sure it isn't a course name containing "实验" or "综合" like "大学物理实验" or "综合英语"
      if (/(?:大学|高等|基础|现代|中国|工程|电路|信号|有机|无机|分析|物理|生物|化学|数学|英语|计算机|数据结构|操作系统|程序设计|原理|概论|导论|基础教程|理论|课程设计)$/.test(t)) {
        return false;
      }
      if (/实验$|综合$|理论$|英语$|物理$|化学$/.test(t) && !/\d/.test(t)) return false;
      return true;
    }
    return false;
  }

  function looksLikeSeatNote(text) {
    const t = toHalfWidth(text).trim();
    return /^(?:座位号?|座号|考场号)\s*[:：]?\s*[A-Za-z0-9-]+号?$/.test(t);
  }

  function cleanCourseName(raw) {
    let s = toHalfWidth(raw);
    // Remove leading/inline labels
    s = s.replace(/^(?:课程名称|课程名|考试科目|科目名称|科目|课程)\s*[:：]\s*/, '');
    // Remove leading index like "1." or "01 "
    s = s.replace(/^\d{1,2}[.、)\s]+(?=[\u4e00-\u9fa5A-Za-z])/, '');
    // Remove leading full or partial course code in brackets/parens (e.g. "(107447030-89)", "0-89)", ")", "[MATH101]")
    s = s.replace(/^(?:\[[A-Za-z0-9\-_.\s]*\]|\([A-Za-z0-9\-_.\s]{0,20}\)|[A-Za-z0-9\-_.\s]{0,16}[)\]]|[A-Za-z]{1,6}[-_.]?\d{3,}[A-Za-z0-9\-_]*|\d{5,}[A-Za-z0-9\-_]*)\s*[-_:：]?\s*/, '');
    // Remove trailing course code in brackets like "高等数学[MATH101]" or empty parens "()" left by faint Roman numerals
    s = s.replace(/\s*\[[A-Za-z0-9\-_.]{3,}\]\s*$/, '');
    s = s.replace(/\(\s*\)\s*$/, '');
    // Remove exam mode/status badges attached to course title
    s = stripMode(s);
    // Remove trailing credit/type tags or stray colon
    s = s.replace(/\s*(?:\d(?:\.\d)?\s*学分|必修|选修|限选|已安排|待考试?)\s*$/g, '');
    s = s.replace(/^[:：.\-—\s]+|[:：\s]+$/g, '');
    return cleanSafeText(s, 40);
  }

  function cleanLocation(raw) {
    let s = toHalfWidth(raw);
    s = s.replace(/^(?:考试地点|考场名称|考试教室|考场|教室|地点)\s*[:：]\s*/, '');
    // Extract embedded seat number cleanly if present
    let seat = '';
    const sm = s.match(/(?:座位号?|座号)\s*[:：]?\s*(\d{1,3}号?)/);
    if (sm) {
      seat = '座位号 ' + sm[1].replace(/号$/, '');
      s = s.replace(sm[0], ' ');
    }
    // Strip diagonal watermark numeric fragments (e.g. "20261", "20261214160127")
    s = s.replace(/(?:^|\s)\d{5,}(?=\s|$)/g, ' ');
    return { location: cleanSafeText(s, 36), seat };
  }

  function isValidCourseCandidate(text) {
    const name = cleanCourseName(text);
    if (!name || name.length < 2) return false;
    if (isNoiseText(name)) return false;
    if (looksLikeLocation(name)) return false;
    // Must contain at least one Chinese character or 2+ English letters
    if (!/[\u4e00-\u9fa5]/.test(name) && !/[A-Za-z]{2,}/.test(name)) return false;
    // Reject obvious person name + role labels or pure weekday/date
    if (/^(?:主考|监考|任课)?教师/.test(name)) return false;
    if (/^(?:星期|周)[一二三四五六日天]$/.test(name)) return false;
    if (/^(?:座位|考场|时间|日期|地点|方式|备注|课程|科目)$/.test(name)) return false;
    return true;
  }

  // Group OCR blocks into horizontal visual rows using Y-center & overlap.
  function groupBlocksIntoRows(blocks) {
    if (!blocks.length) return [];
    const sorted = blocks.slice().sort((a, b) => a.cy - b.cy || a.box[0] - b.box[0]);
    const rows = [];

    for (const blk of sorted) {
      let bestRow = null;
      let bestScore = Infinity;

      for (let i = rows.length - 1; i >= Math.max(0, rows.length - 8); i--) {
        const row = rows[i];
        const overlap = Math.min(row.y1, blk.box[3]) - Math.max(row.y0, blk.box[1]);
        const minH = Math.max(1, Math.min(row.avgH, blk.h));
        const dy = Math.abs(row.cy - blk.cy);
        const sameLine = overlap > minH * 0.35 || dy <= minH * 0.52;
        if (sameLine && dy < bestScore) {
          bestScore = dy;
          bestRow = row;
        }
      }

      if (bestRow) {
        bestRow.blocks.push(blk);
        const n = bestRow.blocks.length;
        bestRow.cy = (bestRow.cy * (n - 1) + blk.cy) / n;
        bestRow.avgH = (bestRow.avgH * (n - 1) + blk.h) / n;
        bestRow.y0 = Math.min(bestRow.y0, blk.box[1]);
        bestRow.y1 = Math.max(bestRow.y1, blk.box[3]);
      } else {
        rows.push({
          blocks: [blk],
          cy: blk.cy,
          avgH: blk.h,
          y0: blk.box[1],
          y1: blk.box[3],
        });
      }
    }

    for (const row of rows) {
      row.blocks.sort((a, b) => a.box[0] - b.box[0]);
      row.text = row.blocks.map(b => b.text).join(' ');
    }
    rows.sort((a, b) => a.cy - b.cy);
    return rows;
  }

  // Filter out mobile status bar at very top of tall phone screenshots (e.g. "09:41", "5G", "88%").
  function filterStatusBar(blocks, imageWidth, imageHeight) {
    if (!imageHeight || !imageWidth) return blocks;
    const isPhoneTall = imageHeight / imageWidth >= 1.35;
    if (!isPhoneTall) return blocks;
    const topBand = imageHeight * 0.055;
    return blocks.filter(b => {
      if (b.cy > topBand) return true;
      const t = toHalfWidth(b.text).trim();
      if (/^[0-2]?\d:[0-5]\d$/.test(t)) return false;
      if (/^(?:5G|4G|3G|HD|VoLTE|LTE|Wi-?Fi|\d{1,3}%|中国移动|中国联通|中国电信|中国广电)$/i.test(t)) return false;
      return true;
    });
  }

  // Find header row & column definitions if this is a table screenshot.
  function detectTableHeader(rows) {
    let best = null;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const row = rows[i];
      if (row.blocks.length < 2) continue;
      const cols = [];
      let meaningful = 0;
      let hasCourse = false;
      let hasDateOrTime = false;

      for (const blk of row.blocks) {
        const key = classifyHeaderCell(blk.text);
        if (key) {
          cols.push({ key, x0: blk.box[0], x1: blk.box[2], cx: blk.cx, text: blk.text });
          if (key !== 'ignore') meaningful++;
          if (key === 'course') hasCourse = true;
          if (key === 'datetime' || key === 'date' || key === 'time') hasDateOrTime = true;
        }
      }

      if (meaningful >= 2 && (hasCourse || hasDateOrTime)) {
        const score = meaningful * 10 + (hasCourse ? 8 : 0) + (hasDateOrTime ? 8 : 0) + cols.length;
        if (!best || score > best.score) {
          best = { rowIndex: i, cols, score, y1: row.y1 };
        }
      }
    }
    if (!best) return null;

    // Build horizontal column bands using midpoints between adjacent header centers.
    const sortedCols = best.cols.slice().sort((a, b) => a.cx - b.cx);
    for (let i = 0; i < sortedCols.length; i++) {
      const prev = sortedCols[i - 1];
      const next = sortedCols[i + 1];
      sortedCols[i].left = prev ? (prev.cx + sortedCols[i].cx) / 2 : -Infinity;
      sortedCols[i].right = next ? (sortedCols[i].cx + next.cx) / 2 : Infinity;
    }
    return { rowIndex: best.rowIndex, cols: sortedCols, y1: best.y1 };
  }

  function assignColumn(blk, cols) {
    // Prefer column whose bounding interval overlaps the block most; fallback to nearest center.
    let bestCol = null;
    let bestOverlap = 0;
    for (const col of cols) {
      const ov = Math.min(col.right, blk.box[2]) - Math.max(col.left, blk.box[0]);
      if (ov > bestOverlap) {
        bestOverlap = ov;
        bestCol = col;
      }
    }
    if (bestCol) return bestCol;

    let nearest = cols[0];
    let minDist = Infinity;
    for (const col of cols) {
      const d = Math.abs(blk.cx - col.cx);
      if (d < minDist) {
        minDist = d;
        nearest = col;
      }
    }
    return nearest;
  }

  // Parse table mode when explicit header row is detected.
  function parseTableWithHeader(rows, header, parseOpts) {
    const dataRows = rows.slice(header.rowIndex + 1);
    if (!dataRows.length) return [];

    // Estimate typical row height for wrapped-line merging.
    const heights = dataRows.map(r => r.avgH).sort((a, b) => a - b);
    const medH = heights[Math.floor(heights.length / 2)] || 24;

    // Step 1: Map each visual row into column buckets.
    const mapped = [];
    for (const row of dataRows) {
      const buckets = { course: [], datetime: [], date: [], time: [], location: [], mode: [], seat: [], note: [], ignore: [] };
      const scores = [];
      let hasRowIndex = false;
      for (const blk of row.blocks) {
        scores.push(blk.score);
        const col = assignColumn(blk, header.cols);
        buckets[col.key].push(blk);
        if (col.key === 'ignore' && /^\d{1,2}$/.test(toHalfWidth(blk.text))) {
          hasRowIndex = true;
        }
      }
      const rowText = row.blocks.map(b => b.text).join(' ');
      if (/^(?:共\s*\d+|第\s*\d+\s*页|合计|总计|打印时间|备注[:：]|说明[:：])/.test(toHalfWidth(rowText))) {
        continue;
      }
      mapped.push({ row, buckets, scores, hasRowIndex });
    }

    // Step 2: Merge wrapped continuation lines inside multi-line table cells.
    const mergedRows = [];
    for (const item of mapped) {
      const prev = mergedRows[mergedRows.length - 1];
      const dtText = [...item.buckets.datetime, ...item.buckets.date, ...item.buckets.time].map(b => b.text).join(' ');
      const curDate = parseDateFromText(dtText, { ...parseOpts, allowLooseDot: true });
      const curTime = parseTimeFromText(dtText);
      const curCourse = item.buckets.course.map(b => b.text).join('').trim();

      if (prev) {
        const yGap = item.row.y0 - prev.row.y1;
        const prevDtText = [...prev.buckets.datetime, ...prev.buckets.date, ...prev.buckets.time].map(b => b.text).join(' ');
        const prevDate = parseDateFromText(prevDtText, { ...parseOpts, allowLooseDot: true });
        const prevTime = parseTimeFromText(prevDtText);
        const prevCourse = prev.buckets.course.map(b => b.text).join('').trim();

        const isContinuation =
          !item.hasRowIndex &&
          yGap < medH * 1.45 &&
          (
            // Case A: previous row has date (or course) and this row adds time (wrapped datetime cell) without a new date!
            (!curDate && curTime && !prevTime && prevDate) ||
            // Case B: this row has neither date nor time, just wrapped course/location/note continuation!
            (!curDate && !curTime && (curCourse || item.buckets.location.length || item.buckets.note.length) && prevCourse)
          );

        if (isContinuation) {
          for (const key of Object.keys(item.buckets)) {
            prev.buckets[key].push(...item.buckets[key]);
          }
          prev.scores.push(...item.scores);
          prev.row.y1 = Math.max(prev.row.y1, item.row.y1);
          continue;
        }
      }
      mergedRows.push(item);
    }

    // Step 3: Extract structured exam records from each merged table row.
    const exams = [];
    for (const item of mergedRows) {
      const b = item.buckets;
      const rawCourse = b.course.map(x => x.text).join('');
      const dtCombined = [...b.datetime, ...b.date, ...b.time].map(x => x.text).join(' ');
      const dateStr = [...b.date, ...b.datetime].map(x => x.text).join(' ') || dtCombined;
      const timeStr = [...b.time, ...b.datetime].map(x => x.text).join(' ') || dtCombined;
      const rawLoc = b.location.map(x => x.text).join(' ');
      const rawMode = [...b.mode, ...b.course, ...b.note].map(x => x.text).join(' ');
      const rawSeat = b.seat.map(x => x.text).join(' ').trim();
      const rawNote = b.note.map(x => x.text).join(' ');

      let dateInfo = parseDateFromText(dateStr, { ...parseOpts, allowLooseDot: true });
      let timeInfo = parseTimeFromText(timeStr);

      // Fallback: if date/time spilled slightly into adjacent column due to wide text, scan whole row!
      const wholeRowText = item.row.blocks.map(x => x.text).join(' ');
      if (!dateInfo) dateInfo = parseDateFromText(wholeRowText, { ...parseOpts, allowLooseDot: false });
      if (!timeInfo) timeInfo = parseTimeFromText(wholeRowText);

      const name = cleanCourseName(rawCourse);
      const { location, seat } = cleanLocation(rawLoc);
      const mode = extractMode(rawMode);
      const noteParts = [];
      if (seat) noteParts.push(seat);
      else if (rawSeat && /^[A-Za-z0-9-]{1,6}号?$/.test(toHalfWidth(rawSeat))) {
        noteParts.push('座位号 ' + toHalfWidth(rawSeat).replace(/号$/, ''));
      }
      const cleanedNote = cleanSafeText(
        rawNote.replace(/^(?:座位号?|座号|备注)\s*[:：]?\s*/, m => (/座/.test(m) ? '座位号 ' : '')),
        40
      );
      if (cleanedNote && cleanedNote !== mode && cleanedNote !== seat && !isNoiseText(cleanedNote)) {
        noteParts.push(cleanedNote);
      }

      // Skip rows that have neither a valid course name nor date/time.
      if (!name && !dateInfo && !timeInfo) continue;
      if (!dateInfo && !timeInfo && !isValidCourseCandidate(rawCourse)) continue;

      const avgConf = item.scores.length
        ? item.scores.reduce((s, v) => s + v, 0) / item.scores.length
        : 0.7;

      exams.push({
        name,
        examDate: dateInfo ? dateInfo.date : '',
        startTime: timeInfo ? timeInfo.startTime : '',
        endTime: timeInfo ? timeInfo.endTime : '',
        duration: timeInfo ? timeInfo.duration : null,
        location,
        mode,
        note: cleanSafeText(noteParts.join(' · '), 40),
        yearInferred: !!(dateInfo && dateInfo.yearInferred),
        confidence: Math.round(avgConf * 1000) / 1000,
        rawText: wholeRowText,
      });
    }

    return exams;
  }

  // Parse headerless tables (cropped tables) OR mobile card-style lists OR date-header grouped lists.
  function parseFlexibleLayout(rows, parseOpts) {
    // First check if rows look like a headerless horizontal table (most date-bearing rows also contain course & multiple horizontal cells).
    const rowsWithDate = [];
    const rowsWithTime = [];
    for (let i = 0; i < rows.length; i++) {
      const txt = rows[i].text;
      const d = parseDateFromText(txt, parseOpts);
      const t = parseTimeFromText(txt);
      if (d) rowsWithDate.push({ i, d, t, blocks: rows[i].blocks.length });
      else if (t) rowsWithTime.push({ i, t, blocks: rows[i].blocks.length });
    }

    const multiCellDateRows = rowsWithDate.filter(r => r.blocks >= 2 && hasCourseOutsideDateTime(rows[r.i], parseOpts));
    if (multiCellDateRows.length >= 2 && multiCellDateRows.length >= rowsWithDate.length * 0.55) {
      return parseHeaderlessTable(rows, parseOpts);
    }

    return parseCardsOrGroupedList(rows, parseOpts);
  }

  function hasCourseOutsideDateTime(row, parseOpts) {
    for (const blk of row.blocks) {
      const t = blk.text;
      if (parseDateFromText(t, parseOpts) || parseTimeFromText(t)) continue;
      if (isValidCourseCandidate(t)) return true;
    }
    return false;
  }

  function parseHeaderlessTable(rows, parseOpts) {
    const exams = [];
    let currentSectionDate = null;

    for (const row of rows) {
      const rowText = row.text;
      const dateInfo = parseDateFromText(rowText, parseOpts);
      const timeInfo = parseTimeFromText(rowText);

      // Check if row is purely a date header (e.g. "12月29日 星期二")
      if (dateInfo && !timeInfo && !hasCourseOutsideDateTime(row, parseOpts)) {
        currentSectionDate = dateInfo;
        continue;
      }

      if (!dateInfo && !timeInfo) continue;

      const usedDate = dateInfo || currentSectionDate;
      let location = '';
      let mode = extractMode(rowText);
      const noteParts = [];
      const courseCandidates = [];

      for (const blk of row.blocks) {
        let txt = blk.text;
        const hasD = !!parseDateFromText(txt, parseOpts);
        const hasT = !!parseTimeFromText(txt);
        if (hasD || hasT) {
          // Strip date/time fragment to see if a course name was glued to it in the same OCR box.
          let rem = stripTermTokens(txt);
          const dMatch = parseDateFromText(rem, parseOpts);
          if (dMatch) rem = rem.replace(dMatch.matched, ' ');
          const tMatch = parseTimeFromText(rem);
          if (tMatch) rem = rem.replace(tMatch.matched, ' ');
          rem = rem.replace(/^(?:考试时间|考试日期|时间|日期)\s*[:：]?\s*/, '').replace(/[()（）]/g, ' ').trim();
          if (isValidCourseCandidate(rem)) courseCandidates.push({ text: cleanCourseName(rem), x0: blk.box[0], score: blk.score });
          continue;
        }
        if (looksLikeSeatNote(txt)) {
          noteParts.push(cleanSafeText(toHalfWidth(txt).replace(/[:：]/g, ' '), 20));
          continue;
        }
        if (isNoiseText(txt)) continue;
        const m = extractMode(txt);
        if (m && cleanCourseName(txt) === '') {
          mode = mode || m;
          continue;
        }
        if (looksLikeLocation(txt)) {
          const { location: loc, seat } = cleanLocation(txt);
          if (loc) location = location ? location + ' ' + loc : loc;
          if (seat) noteParts.push(seat);
          continue;
        }
        if (isValidCourseCandidate(txt)) {
          courseCandidates.push({ text: cleanCourseName(txt), x0: blk.box[0], score: blk.score });
        }
      }

      // Prefer the leftmost meaningful course candidate (excluding likely 2-3 char teacher names when a longer course exists).
      let name = '';
      if (courseCandidates.length === 1) {
        name = courseCandidates[0].text;
      } else if (courseCandidates.length > 1) {
        const longOnes = courseCandidates.filter(c => c.text.length >= 4);
        name = (longOnes[0] || courseCandidates[0]).text;
      }

      if (!name && !usedDate) continue;

      const avgConf = row.blocks.reduce((s, b) => s + b.score, 0) / Math.max(1, row.blocks.length);
      exams.push({
        name,
        examDate: usedDate ? usedDate.date : '',
        startTime: timeInfo ? timeInfo.startTime : '',
        endTime: timeInfo ? timeInfo.endTime : '',
        duration: timeInfo ? timeInfo.duration : null,
        location: cleanSafeText(location, 36),
        mode,
        note: cleanSafeText(noteParts.join(' · '), 40),
        yearInferred: !!(usedDate && usedDate.yearInferred),
        confidence: Math.round(avgConf * 1000) / 1000,
        rawText: rowText,
      });
    }
    return exams;
  }

  function parseCardsOrGroupedList(rows, parseOpts) {
    // Annotate each visual row with its semantic features.
    const annotated = rows.map((row, idx) => {
      const txt = toHalfWidth(row.text);
      const dateInfo = parseDateFromText(txt, parseOpts);
      const timeInfo = parseTimeFromText(txt);
      const mode = extractMode(txt);
      const isLocLine = /^(?:考试地点|考场名称|考试教室|考场|教室|地点)\s*[:：]/.test(txt) || (!dateInfo && !timeInfo && looksLikeLocation(txt));
      const isTimeLabel = /^(?:考试时间|考试日期|开考时间|考试场次|时间|日期)\s*[:：]/.test(txt);
      const isCourseLabel = /^(?:课程名称|课程名|考试科目|科目名称|科目|课程)\s*[:：]/.test(txt);
      const isSeatLine = /(?:座位号?|座号)\s*[:：]?\s*\d{1,3}/.test(txt);
      const isMetaNoiseLine = /(?:^|\s)(?:考试名称|考试类型|考试批次|准考证号|考试提示信息|考试说明|选择显示风格|时间轴模式|日历模式|考试时间轴|[课果]程代码|课程编号|选课课号|课号|考试周次|周次|任课教师|授课教师|开课学院|教学班)\s*[:：]?/.test(txt);
      const isNoise = (isMetaNoiseLine || isNoiseText(txt)) && !dateInfo && !timeInfo && !isLocLine && !isSeatLine;

      // Determine if this row is purely a date group header (e.g. "12月29日 星期二")
      let isDateHeader = false;
      if (dateInfo && !timeInfo && !isTimeLabel && !isLocLine && !isCourseLabel) {
        const rem = stripTermTokens(txt)
          .replace(dateInfo.matched, '')
          .replace(/(?:星期|周)[一二三四五六日天]|今天|明天|后天|\(|\)|（|）|\s|第\d+周/g, '')
          .trim();
        if (!rem) isDateHeader = true;
      }

      // Extract course title candidate from this row
      let courseCand = '';
      if (isCourseLabel) {
        courseCand = cleanCourseName(txt);
      } else if (!isDateHeader && !isTimeLabel && !isLocLine && !isNoise) {
        // Check blocks individually (e.g., mobile card top row has "高等数学(上)" on left and "[闭卷]" badge on right,
        // or grouped row has "08:30-10:30   有机化学   化院201").
        const nonMeta = [];
        for (const blk of row.blocks) {
          const bt = toHalfWidth(blk.text);
          if (parseDateFromText(bt, parseOpts) || parseTimeFromText(bt)) continue;
          if (looksLikeLocation(bt) || looksLikeSeatNote(bt)) continue;
          if (extractMode(bt) && !cleanCourseName(bt)) continue;
          if (isValidCourseCandidate(bt)) nonMeta.push(cleanCourseName(bt));
        }
        if (nonMeta.length) courseCand = nonMeta[0];
      }

      return {
        idx,
        row,
        txt,
        dateInfo,
        timeInfo,
        mode,
        isLocLine,
        isTimeLabel,
        isCourseLabel,
        isSeatLine,
        isDateHeader,
        isNoise,
        courseCand,
      };
    });

    // Check if this is a date-header grouped list (has >=1 date headers followed by time-bearing rows without their own dates).
    const hasDateHeaders = annotated.some(a => a.isDateHeader);
    const exams = [];

    if (hasDateHeaders) {
      let activeDate = null;
      for (let i = 0; i < annotated.length; i++) {
        const cur = annotated[i];
        if (cur.isDateHeader) {
          activeDate = cur.dateInfo;
          continue;
        }
        if (cur.timeInfo && activeDate && !cur.dateInfo) {
          let name = cur.courseCand;
          let location = '';
          let mode = cur.mode;
          const notes = [];
          const confs = cur.row.blocks.map(b => b.score);

          for (const blk of cur.row.blocks) {
            if (looksLikeLocation(blk.text)) {
              const loc = cleanLocation(blk.text);
              if (loc.location) location = loc.location;
              if (loc.seat) notes.push(loc.seat);
            }
          }

          // Check immediately preceding row (if it's a standalone title without time/date)
          if (!name && i > 0) {
            const prev = annotated[i - 1];
            if (!prev.isDateHeader && !prev.timeInfo && !prev.dateInfo && !prev.isLocLine && prev.courseCand) {
              name = prev.courseCand;
              mode = mode || prev.mode;
              confs.push(...prev.row.blocks.map(b => b.score));
            }
          }
          // Check immediately following location/note lines belonging to this card
          let j = i + 1;
          while (j < annotated.length && !annotated[j].isDateHeader && !annotated[j].timeInfo && !annotated[j].dateInfo) {
            const nxt = annotated[j];
            if (nxt.isLocLine) {
              const loc = cleanLocation(nxt.txt);
              if (loc.location && !location) location = loc.location;
              if (loc.seat) notes.push(loc.seat);
              confs.push(...nxt.row.blocks.map(b => b.score));
            } else if (nxt.isSeatLine) {
              const loc = cleanLocation(nxt.txt);
              if (loc.seat) notes.push(loc.seat);
            } else if (!name && nxt.courseCand) {
              name = nxt.courseCand;
            } else {
              break;
            }
            j++;
          }

          exams.push({
            name,
            examDate: activeDate.date,
            startTime: cur.timeInfo.startTime,
            endTime: cur.timeInfo.endTime,
            duration: cur.timeInfo.duration,
            location: cleanSafeText(location, 36),
            mode,
            note: cleanSafeText(notes.join(' · '), 40),
            yearInferred: !!activeDate.yearInferred,
            confidence: Math.round((confs.reduce((s, v) => s + v, 0) / Math.max(1, confs.length)) * 1000) / 1000,
            rawText: cur.txt,
          });
        }
      }
      if (exams.length) return exams;
    }

    // General mobile card parser: anchor on each row carrying a date or a date+time, or split cards by anchors.
    const anchors = [];
    for (let i = 0; i < annotated.length; i++) {
      const a = annotated[i];
      if (a.isDateHeader) continue;
      const prevHasDateOnly = i > 0 && annotated[i - 1].dateInfo && !annotated[i - 1].timeInfo;
      if (a.dateInfo) {
        anchors.push(i);
      } else if (a.isTimeLabel && a.timeInfo && !prevHasDateOnly) {
        anchors.push(i);
      } else if (a.timeInfo && !annotated[i - 1]?.dateInfo) {
        // Standalone time row (no date on previous row)
        anchors.push(i);
      }
    }

    // Track consumed line indices so neighboring cards don't steal each other's titles/locations.
    const used = new Set();

    for (let k = 0; k < anchors.length; k++) {
      const idx = anchors[k];
      if (used.has(idx)) continue;
      const cur = annotated[idx];
      const prevAnchor = k > 0 ? anchors[k - 1] : -1;
      const nextAnchor = k + 1 < anchors.length ? anchors[k + 1] : annotated.length;

      let dateInfo = cur.dateInfo;
      let timeInfo = cur.timeInfo;
      let name = cur.courseCand;
      let location = '';
      let mode = cur.mode;
      const notes = [];
      const confs = cur.row.blocks.map(b => b.score);
      const rawLines = [cur.txt];
      used.add(idx);

      // Extract any location/seat inline on anchor row
      for (const blk of cur.row.blocks) {
        if (!parseDateFromText(blk.text, parseOpts) && !parseTimeFromText(blk.text)) {
          if (looksLikeLocation(blk.text)) {
            const loc = cleanLocation(blk.text);
            if (loc.location) location = loc.location;
            if (loc.seat) notes.push(loc.seat);
          } else if (looksLikeSeatNote(blk.text)) {
            notes.push(cleanSafeText(toHalfWidth(blk.text).replace(/[:：]/g, ' '), 20));
          }
        }
      }

      // Look backward (up to 4 rows, skipping noise like "考试名称: 期末考试", joining wrapped 2-line titles).
      if (!name) {
        const titleParts = [];
        for (let p = idx - 1; p > prevAnchor && p >= idx - 4; p--) {
          if (used.has(p)) break;
          const prev = annotated[p];
          if (prev.isLocLine || prev.isSeatLine) break;
          if (prev.isNoise) {
            // Stop once we have already collected part of the course title and hit a banner/watermark above it.
            if (titleParts.length) break;
            continue;
          }
          if (prev.courseCand) {
            titleParts.unshift(prev.courseCand);
            mode = mode || prev.mode;
            confs.push(...prev.row.blocks.map(b => b.score));
            rawLines.unshift(prev.txt);
            used.add(p);
            // Collect at most 2 wrapped title lines (e.g. long ideological/political course name + "概论")
            if (titleParts.length >= 2) break;
          } else if (titleParts.length) {
            break;
          }
        }
        if (titleParts.length) {
          name = cleanSafeText(titleParts.join(''), 40);
        }
      }

      // Look forward (up to 6 rows, skipping metadata like "考试周次: 第19周", stopping before next card's title).
      const nextCardTitleIdx = (() => {
        if (nextAnchor >= annotated.length) return annotated.length;
        for (let p = nextAnchor - 1; p > idx && p >= nextAnchor - 3; p--) {
          const cand = annotated[p];
          if (cand.isLocLine || cand.isSeatLine || cand.isTimeLabel) break;
          if (cand.isNoise) continue;
          if (cand.courseCand && !cand.dateInfo && !cand.timeInfo) return p;
        }
        return nextAnchor;
      })();

      for (let f = idx + 1; f < nextCardTitleIdx && f <= idx + 6; f++) {
        if (used.has(f)) break;
        const nxt = annotated[f];
        if (!timeInfo && nxt.timeInfo && !nxt.dateInfo) {
          timeInfo = nxt.timeInfo;
          confs.push(...nxt.row.blocks.map(b => b.score));
          rawLines.push(nxt.txt);
          used.add(f);
          continue;
        }
        if (nxt.isLocLine) {
          const loc = cleanLocation(nxt.txt);
          if (loc.location && !location) location = loc.location;
          if (loc.seat) notes.push(loc.seat);
          mode = mode || nxt.mode;
          confs.push(...nxt.row.blocks.map(b => b.score));
          rawLines.push(nxt.txt);
          used.add(f);
          continue;
        }
        if (nxt.isSeatLine) {
          const loc = cleanLocation(nxt.txt);
          if (loc.seat) notes.push(loc.seat);
          rawLines.push(nxt.txt);
          used.add(f);
          continue;
        }
        if (nxt.isNoise) {
          continue;
        }
        if (nxt.mode && !nxt.courseCand) {
          mode = mode || nxt.mode;
          rawLines.push(nxt.txt);
          used.add(f);
          continue;
        }
        if (/^(?:备注|说明|考试方式|考核方式)\s*[:：]/.test(nxt.txt)) {
          mode = mode || nxt.mode;
          const cleaned = cleanSafeText(nxt.txt.replace(/^(?:备注|说明|考试方式|考核方式)\s*[:：]\s*/, ''), 36);
          if (cleaned && cleaned !== mode) notes.push(cleaned);
          rawLines.push(nxt.txt);
          used.add(f);
          continue;
        }
        // Stop scanning if we hit an unrelated course title
        if (nxt.courseCand) break;
      }

      if (!name && !dateInfo) continue;

      exams.push({
        name,
        examDate: dateInfo ? dateInfo.date : '',
        startTime: timeInfo ? timeInfo.startTime : '',
        endTime: timeInfo ? timeInfo.endTime : '',
        duration: timeInfo ? timeInfo.duration : null,
        location: cleanSafeText(location, 36),
        mode,
        note: cleanSafeText(notes.join(' · '), 40),
        yearInferred: !!(dateInfo && dateInfo.yearInferred),
        confidence: Math.round((confs.reduce((s, v) => s + v, 0) / Math.max(1, confs.length)) * 1000) / 1000,
        rawText: rawLines.join(' | '),
      });
    }

    return exams;
  }

  // Evaluate warnings & duplicate flags across a list of exam items (supports multi-screenshot merging + existing courses).
  function evaluateItems(items, options = {}) {
    const baseDate = validIsoDate(options.baseDate) ? options.baseDate : new Date().toISOString().slice(0, 10);
    const existingNames = new Set((options.existingNames || []).map(normalizeKey).filter(Boolean));

    // Pre-count checked items by normalized name & exact key so ALL conflicting checked rows are clearly marked
    // and unchecking one row immediately resolves the conflict on the remaining row.
    const checkedNameCount = new Map();
    const checkedExactFirst = new Map();
    const checkedNameFirst = new Map();

    items.forEach((item, idx) => {
      if (item.selected === false) return;
      const nKey = normalizeKey(cleanSafeText(item.name || '', 40));
      const examDate = (item.examDate || '').trim();
      const startTime = (item.startTime || '').trim();
      if (nKey) {
        checkedNameCount.set(nKey, (checkedNameCount.get(nKey) || 0) + 1);
        if (!checkedNameFirst.has(nKey)) checkedNameFirst.set(nKey, idx);
      }
      if (nKey && examDate) {
        const exactKey = `${nKey}|${examDate}|${startTime}`;
        if (!checkedExactFirst.has(exactKey)) checkedExactFirst.set(exactKey, idx);
      }
    });

    return items.map((item, idx) => {
      const issues = [];
      const name = cleanSafeText(item.name || '', 40);
      const examDate = (item.examDate || '').trim();
      const startTime = (item.startTime || '').trim();
      const endTime = (item.endTime || '').trim();
      const isChecked = item.selected !== false;

      if (!name) issues.push({ code: 'missing_name', level: 'error', label: '缺少科目名' });
      if (!examDate || !validIsoDate(examDate)) {
        issues.push({ code: 'missing_date', level: 'error', label: '缺少有效日期' });
      } else {
        const diff = daysBetween(examDate, baseDate);
        if (diff < 0 || diff > 180) {
          issues.push({ code: 'date_out_of_range', level: 'warn', label: diff < 0 ? '早于开始复习日' : '超过 180 天范围' });
        }
      }
      if (item.yearInferred && examDate) {
        issues.push({ code: 'year_inferred', level: 'warn', label: '已推算年份' });
      }
      if (!startTime) {
        issues.push({ code: 'missing_time', level: 'warn', label: '未识别时间（选填）' });
      } else if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) {
        issues.push({ code: 'invalid_time', level: 'error', label: '开始时间格式有误' });
      }
      if (endTime && (!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime) || (startTime && toMins(endTime) <= toMins(startTime)))) {
        issues.push({ code: 'invalid_end_time', level: 'warn', label: '结束时间需晚于开始时间' });
      }
      if (typeof item.confidence === 'number' && item.confidence < 0.8) {
        issues.push({ code: 'low_confidence', level: 'warn', label: '识别置信度偏低' });
      }

      // Recompute duration from startTime & endTime if both valid.
      let duration = item.duration ?? null;
      if (startTime && endTime && /^\d{2}:\d{2}$/.test(startTime) && /^\d{2}:\d{2}$/.test(endTime)) {
        const diffM = toMins(endTime) - toMins(startTime);
        duration = diffM >= 15 && diffM <= 480 ? diffM : null;
      } else if (!endTime) {
        duration = null;
      }

      // Duplicate detection
      const nKey = normalizeKey(name);
      const exactKey = nKey && examDate ? `${nKey}|${examDate}|${startTime}` : '';
      let isDuplicate = false;
      let isExtraDuplicate = false;

      if (isChecked) {
        if (exactKey && checkedExactFirst.get(exactKey) !== idx) {
          isDuplicate = true;
          isExtraDuplicate = true;
          issues.push({ code: 'duplicate_exact', level: 'error', label: '与上方条目重复' });
        } else if (nKey && (checkedNameCount.get(nKey) || 0) > 1) {
          isDuplicate = true;
          isExtraDuplicate = checkedNameFirst.get(nKey) !== idx;
          issues.push({
            code: 'duplicate_name',
            level: 'error',
            label: isExtraDuplicate ? '同名重复（建议取消或改名）' : `有 ${checkedNameCount.get(nKey)} 条同名科目`,
          });
        } else if (nKey && existingNames.has(nKey)) {
          isDuplicate = true;
          isExtraDuplicate = true;
          issues.push({ code: 'duplicate_existing', level: 'warn', label: '表单中已有同名科目' });
        }
      } else {
        // Still show a gentle informational tag on unchecked duplicates so user knows why it was unchecked.
        if (exactKey && checkedExactFirst.has(exactKey)) {
          issues.push({ code: 'duplicate_exact', level: 'warn', label: '重复项（已取消）' });
        } else if (nKey && existingNames.has(nKey)) {
          issues.push({ code: 'duplicate_existing', level: 'warn', label: '表单已有（已取消）' });
        }
      }

      return {
        ...item,
        name,
        examDate,
        startTime,
        endTime,
        duration,
        location: cleanSafeText(item.location || '', 36),
        mode: cleanSafeText(item.mode || '', 12),
        note: cleanSafeText(item.note || '', 40),
        isDuplicate,
        isExtraDuplicate,
        issues,
      };
    });
  }

  function normalizeKey(name) {
    return toHalfWidth(name || '').toLowerCase().replace(/[\s()（）\-_·•]/g, '');
  }

  // Main entry point: parse OCR blocks from one screenshot into structured exam items.
  function parseOcrBlocks(blocks, options = {}) {
    if (!Array.isArray(blocks) || !blocks.length) {
      return { layout: 'empty', exams: [], rawText: '' };
    }

    const normalized = blocks
      .filter(b => b && typeof b.text === 'string' && b.text.trim() && Array.isArray(b.box) && b.box.length === 4)
      .map(b => {
        const [x0, y0, x1, y1] = b.box;
        return {
          text: b.text.trim(),
          score: typeof b.score === 'number' ? b.score : 0.9,
          box: [x0, y0, x1, y1],
          cx: (x0 + x1) / 2,
          cy: (y0 + y1) / 2,
          w: Math.max(1, x1 - x0),
          h: Math.max(1, y1 - y0),
        };
      });

    const filtered = filterStatusBar(normalized, options.imageWidth || 0, options.imageHeight || 0);
    const rows = groupBlocksIntoRows(filtered);
    const rawText = rows.map(r => r.text).join('\n');

    const termHint = extractTermHint(rawText);
    const explicitYears = [];
    const yrMatches = stripTermTokens(rawText).matchAll(/(?:^|[^\d])(20\d{2})[-/.年](?:1[0-2]|0?[1-9])[-/.月]/g);
    for (const m of yrMatches) explicitYears.push(Number(m[1]));

    const parseOpts = {
      baseDate: options.baseDate || new Date().toISOString().slice(0, 10),
      termHint,
      explicitYears,
    };

    const header = detectTableHeader(rows);
    let layout = 'card';
    let exams = [];

    if (header) {
      layout = 'table';
      exams = parseTableWithHeader(rows, header, parseOpts);
    }

    // Fallback to flexible layout if header detection yielded 0 exams (e.g., unusual mobile header).
    if (!exams.length) {
      layout = header ? 'hybrid' : 'card';
      exams = parseFlexibleLayout(rows, parseOpts);
    }

    // Attach source screenshot metadata and run evaluation.
    const withSource = exams.map((ex, idx) => ({
      id: (options.sourceId || 'img') + '-' + idx + '-' + Math.random().toString(36).slice(2, 6),
      sourceId: options.sourceId || '',
      selected: true,
      ...ex,
    }));

    const evalOpts = {
      baseDate: parseOpts.baseDate,
      existingNames: options.existingNames || [],
    };
    const initialEval = evaluateItems(withSource, evalOpts).map(item => ({
      ...item,
      // Auto-uncheck exact duplicates so user doesn't accidentally import the same exam twice.
      selected: !item.issues.some(i => i.code === 'duplicate_exact' || i.code === 'duplicate_existing'),
    }));
    const evaluated = evaluateItems(initialEval, evalOpts);

    return { layout, exams: evaluated, rawText, termHint };
  }

  root.ExamParser = {
    parseOcrBlocks,
    evaluateItems,
    parseDateFromText,
    parseTimeFromText,
    cleanCourseName,
    validIsoDate,
    normalizeKey,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
