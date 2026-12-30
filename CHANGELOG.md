# Changelog

## 1.15.2

**What's new**

- 🔒 **Your AdGuard Home / Pi-hole password stays out of the log.** If the address had a mistake and also contained a user name and password, the whole address was written to the log and shown in the settings screen. Now they only say that the address is not valid.

**מה חדש**

- 🔒 **הסיסמה של AdGuard Home או Pi-hole לא מופיעה בלוג.** אם הייתה טעות בכתובת והיא כללה גם שם משתמש וסיסמה, הכתובת המלאה נכתבה בלוג והוצגה במסך ההגדרות. עכשיו כתוב רק שהכתובת לא תקינה.

## 1.15.1

**What's new**

- 🏷️ **Keep device names is safer.** The saved names can no longer be lost when the plugin and the settings screen use the file at the same moment, and a damaged file is kept aside instead of being overwritten.
- 🧹 **A name you clear stays cleared.** A name that was removed in the settings screen could be written back in rare cases.

**מה חדש**

- 🏷️ **שמירת שמות המכשירים בטוחה יותר.** השמות השמורים כבר לא יכולים ללכת לאיבוד כשהפלאגין ומסך ההגדרות משתמשים בקובץ באותו רגע, וקובץ פגום נשמר בצד במקום להימחק.
- 🧹 **שם שמחקת נשאר מחוק.** במקרים נדירים, שם שהוסר במסך ההגדרות היה חוזר.

## 1.15.0

**What's new**

- 🏷️ **Keep device names.** Sometimes the router drops a name you gave a device. Turn on **Keep device names** in **More options**: the plugin remembers each name by MAC address and writes it back when the router loses it (at most once an hour per device, noted in the log). To remove a name, clear it in the device's details on the settings screen. Off by default.

**מה חדש**

- 🏷️ **שמירת שמות המכשירים.** לפעמים הראוטר מאבד שם שנתת למכשיר. מפעילים **שמור את שמות המכשירים** ב-**אפשרויות נוספות**, והפלאגין זוכר כל שם לפי כתובת ה-MAC ומחזיר אותו לבד כשהראוטר מאבד אותו (לכל היותר פעם בשעה לכל מכשיר, ורשום ביומן). כדי למחוק שם, מרוקנים אותו בפרטים של המכשיר במסך ההגדרות. כבוי כברירת מחדל.

## 1.14.0

**What's new**

- 🌍 **The settings screen in 14 languages.** Pick one from the **Language** menu at the top: 🇺🇸 English (default), 🇮🇱 עברית, 🇸🇦 العربية, 🇫🇷 Français, 🇩🇪 Deutsch, 🇪🇸 Español, 🇧🇷 Português, 🇷🇺 Русский, 🇺🇦 Українська, 🇬🇷 Ελληνικά, 🇬🇪 ქართული, 🇮🇳 हिन्दी, 🇨🇳 中文, 🇯🇵 日本語. Arabic and Hebrew are shown right to left, and dates follow the chosen language.
- Nothing changes in Apple Home: tile names stay as they are.

**מה חדש**

- 🌍 **מסך ההגדרות ב-14 שפות.** בוחרים בתפריט **Language** בראש המסך: 🇺🇸 אנגלית (ברירת המחדל), 🇮🇱 עברית, 🇸🇦 ערבית, 🇫🇷 צרפתית, 🇩🇪 גרמנית, 🇪🇸 ספרדית, 🇧🇷 פורטוגזית, 🇷🇺 רוסית, 🇺🇦 אוקראינית, 🇬🇷 יוונית, 🇬🇪 גאורגית, 🇮🇳 הינדית, 🇨🇳 סינית, 🇯🇵 יפנית. ערבית ועברית מוצגות מימין לשמאל, והתאריכים מוצגים לפי השפה שנבחרה.
- ב-Apple Home לא משתנה כלום: שמות האריחים נשארים כמו שהם.

## 1.13.1

**What's new**

- 📢 **A bigger WhatsApp channel banner** – the **Apple Home Israel WhatsApp channel** is now big at the very top of the settings screen and the guide, and every link has its network's own logo: WhatsApp, Facebook, Telegram, Instagram and TikTok. Nothing changes in how the plugin works.

**מה חדש**

- 📢 **באנר גדול לערוץ הוואטסאפ** – **ערוץ הוואטסאפ של בית חכם – Apple Home Israel** מופיע עכשיו בגדול בראש מסך ההגדרות והמדריך, וליד כל קישור יש את הסמל של הרשת: וואטסאפ, פייסבוק, טלגרם, אינסטגרם וטיקטוק. בפעולת הפלאגין לא השתנה כלום.

## 1.13.0

**What's new**

- 📊 **Connection history for every device.** Open a device in **Devices on your network** to see a 24-hour bar of when it was connected, and a 7- or 30-day chart of connected hours per day with the daily average. Tap a day or use the arrows to go back up to a month.
- Devices that are not connected now show when they were last seen, right in the list.
- The history starts when you install this version and is kept for 31 days. It can be turned off in **More options**. (The router does not report how much data each device uses, so the charts show connected time.)

**מה חדש**

- 📊 **היסטוריית חיבור לכל מכשיר.** פותחים מכשיר ב-**המכשירים ברשת שלך** ורואים פס של 24 שעות שמראה מתי הוא היה מחובר, וגרף של 7 או 30 ימים עם שעות החיבור בכל יום וממוצע יומי. לחיצה על יום או על החצים חוזרת עד חודש אחורה.
- ליד מכשיר לא מחובר כתוב עכשיו ברשימה מתי הוא נראה לאחרונה.
- ההיסטוריה נאספת מהרגע שמתקינים את הגרסה הזו ונשמרת 31 יום. אפשר לכבות אותה ב-**אפשרויות נוספות**. (הראוטר לא מדווח כמה נתונים כל מכשיר צורך, לכן הגרפים מראים זמן חיבור.)

## 1.12.4

**What's new**

- 📢 **A new look for the community links** – a fresh banner at the top of the settings screen and in the guide, led by the **Apple Home Israel WhatsApp channel** (new plugins and updates are posted there first), plus the WhatsApp community, the Facebook group and page, and Telegram. Nothing changes in how the plugin works.

**מה חדש**

- 📢 **עיצוב חדש לקישורי הקהילה** – באנר חדש בראש מסך ההגדרות ובמדריך, ובמרכזו **ערוץ הוואטסאפ של בית חכם – Apple Home Israel** (פלאגינים חדשים ועדכונים מתפרסמים שם קודם), ולצידו הקהילה בוואטסאפ, הקבוצה והדף בפייסבוק והטלגרם. בפעולת הפלאגין לא השתנה כלום.

## 1.12.3

**What's new**

- 📰 **What's new, right in the settings screen** – after every update, the settings screen shows a "What's new" box with the latest changes in English and Hebrew. The release notes in Homebridge UI now also carry the links to the Apple Home Israel WhatsApp community and channel. Nothing changes in how the plugin works.

**מה חדש**

- 📰 **מה חדש – ישר במסך ההגדרות** – אחרי כל עדכון מופיעה במסך ההגדרות תיבת "מה חדש" עם השינויים האחרונים, באנגלית ובעברית. גם הערות העדכון ב‑Homebridge UI כוללות עכשיו את הקישורים לקהילה ולערוץ של בית חכם – Apple Home Israel בוואטסאפ. בפעולת הפלאגין לא השתנה כלום.

## 1.12.2

**What's new**

- 💬 **Join the Apple Home Israel community on WhatsApp** – links to the WhatsApp community and channel now appear at the top of the settings screen and in the guide. Get help with setup, ask questions and be the first to hear about new plugins and updates. Nothing changes in how the plugin works.

**מה חדש**

- 💬 **הצטרפו לקהילת בית חכם – Apple Home Israel בוואטסאפ** – קישורים לקהילה ולערוץ בוואטסאפ מופיעים עכשיו בראש מסך ההגדרות ובמדריך. מקבלים עזרה בהתקנה, שואלים שאלות ושומעים ראשונים על פלאגינים חדשים ועדכונים. בפעולת הפלאגין לא השתנה כלום.

## 1.12.1

**What's new**

- New order of the settings screen: router login first, then all the settings boxes (Security alerts, Internet, Internet speed, Fixed IP addresses, Clean up, More options), then Parental controls, and the device list at the bottom.
- The device list is closed by default: tap the arrow on **Devices on your network** to open it. The header shows how many devices are connected.

**מה חדש**

- סדר חדש למסך ההגדרות: קודם הכניסה לראוטר, אחריה כל תיבות ההגדרות (התראות אבטחה, אינטרנט, מהירות אינטרנט, כתובות IP קבועות, ניקוי, אפשרויות נוספות), אחריהן בקרת הורים, ורשימת המכשירים בתחתית.
- רשימת המכשירים סגורה כברירת מחדל: לוחצים על החץ ב-**המכשירים ברשת שלך** כדי לפתוח אותה. בכותרת רואים כמה מכשירים מחוברים.

## 1.12.0

**What's new**

- 🛡️ Five more security alerts, each with its own sensor in the **Security** tile:
  - 🎭 **Router Impersonation** – another device answers for the router's address (ARP spoofing, a man-in-the-middle attack).
  - 🧭 **Rogue DHCP Server** – a second device hands out addresses. Checked by device addresses, and by asking for an offer every 15 minutes.
  - ⬆️ **Router Update Available** – on while a router firmware update is waiting. Turning off automatic updates is also a router-settings alert.
  - 🖥️ **Homebridge UI Login** – repeated wrong passwords on the Homebridge UI login page, or a lockout.
  - ☣️ **Dangerous Site** – a device tries to reach a malware, phishing or scam site, read from AdGuard Home or Pi-hole (v6).
- The **Security alerts** box shows each new check, its status and any one-time command it needs.
- All new alerts are on when security alerts are on (Dangerous Site only after choosing AdGuard Home or Pi-hole). Existing tiles and automations are not touched.

**מה חדש**

- 🛡️ חמש התראות אבטחה חדשות, לכל אחת חיישן משלה באריח **אבטחה**:
  - 🎭 **התחזות לראוטר** – מכשיר אחר עונה בשם הכתובת של הראוטר (ARP spoofing, מתקפת אדם באמצע).
  - 🧭 **שרת DHCP זר** – מכשיר נוסף מחלק כתובות. נבדק לפי כתובות המכשירים, ובבקשת כתובת כל 15 דקות.
  - ⬆️ **עדכון לראוטר** – דולק כל עוד יש עדכון קושחה שמחכה. כיבוי העדכון האוטומטי הוא גם התראת שינוי בהגדרות הראוטר.
  - 🖥️ **כניסה ל Homebridge UI** – סיסמאות שגויות חוזרות במסך הכניסה של Homebridge UI, או נעילת משתמש.
  - ☣️ **אתר מסוכן** – מכשיר מנסה להגיע לאתר נוזקה, פישינג או הונאה, לפי AdGuard Home או Pi-hole (v6).
- התיבה **התראות אבטחה** מראה כל בדיקה חדשה, את המצב שלה ואת הפקודה החד-פעמית אם היא צריכה.
- כל ההתראות החדשות דלוקות כשהתראות האבטחה מופעלות (אתר מסוכן רק אחרי שבוחרים AdGuard Home או Pi-hole). האריחים והאוטומציות הקיימים לא נוגעים.

## 1.11.0

**What's new**

- 🛡️ **Security alerts.** A new **Security** tile in Apple Home with a separate sensor for each kind of alert:
  - **Unknown Device** – a device the plugin has never seen joins your network (optionally also the guest network).
  - **Network Scan** – something on your network knocks on decoy ports on the Homebridge machine (2323, 3389, 5900), the first thing an intruder or infected device does.
  - **Login Attempt** – repeated wrong SSH passwords to the Homebridge machine, or an SSH login from outside the home.
  - **Router Settings Changed** – port forwarding, DMZ, UPnP, firewall, remote management, DNS servers, Wi-Fi security, guest network or WPS changed on the router.
- Sensor names in English or Hebrew. Motion, contact or occupancy sensors.
- New **Security alerts** box on the settings screen: every alert with time and details, **I know this device** and **Ignore this address** buttons (no restart needed), and what is being watched right now.
- `node cli.js <router-ip> security` shows the router security settings that are watched. Passwords are never read into the log or saved.
- Off until you turn it on. Nothing else changes, and existing tiles and automations are not touched.

**מה חדש**

- 🛡️ **התראות אבטחה.** אריח **אבטחה** חדש ב-Apple Home עם חיישן נפרד לכל סוג התראה:
  - **מכשיר לא מוכר** – מכשיר שהפלאגין לא ראה אף פעם מתחבר לרשת (אפשר גם לרשת האורחים).
  - **סריקת רשת** – מכשיר ברשת מנסה פורטים מלכודת במחשב של Homebridge (2323, 3389, 5900), הדבר הראשון שפורץ או מכשיר נגוע עושה.
  - **ניסיון התחברות** – סיסמאות SSH שגויות חוזרות למחשב של Homebridge, או התחברות SSH מחוץ לבית.
  - **שינוי בהגדרות הראוטר** – הפניית פורטים, DMZ, UPnP, חומת אש, ניהול מרחוק, שרתי DNS, אבטחת Wi-Fi, רשת אורחים או WPS השתנו בראוטר.
- שמות החיישנים בעברית או באנגלית. חיישני תנועה, מגע או נוכחות.
- תיבה חדשה **התראות אבטחה** במסך ההגדרות: כל ההתראות עם שעה ופרטים, כפתורים **אני מכיר את המכשיר** ו**התעלם מהכתובת הזו** (בלי הפעלה מחדש), ומה נמצא במעקב עכשיו.
- `node cli.js <router-ip> security` מראה את הגדרות האבטחה של הראוטר שבמעקב. סיסמאות אף פעם לא נקראות ליומן ולא נשמרות.
- כבוי עד שמפעילים. שום דבר אחר לא משתנה, והאריחים והאוטומציות הקיימים לא נוגעים.

## 1.10.1

- ✅ **Node.js 26 support** – the plugin is now marked compatible with Node 26 in Homebridge UI. No code changes.
- ✅ **תמיכה ב‑Node.js 26** – הפלאגין מסומן עכשיו כתואם ל‑Node 26 ב‑Homebridge UI. אין שינוי בקוד, והעדכון בטוח לחלוטין.

## 1.10.0

- Speed test, run by the router itself (the same test as in the Linksys app). The new **Internet speed** box on the settings screen shows the last result and earlier tests, with a button to run one.
- Optional in Apple Home: a **Speed Test** switch that runs a test, and **Download** and **Upload** sensors with the speed in Mbps (shown as lux). Tests run every 12 hours by default.
- `node cli.js <router-ip> speedtest` runs a test from the command line.
- חדש: בדיקת מהירות שהראוטר מריץ בעצמו, כמו באפליקציית Linksys. בתיבה **מהירות אינטרנט** במסך ההגדרות רואים את התוצאה האחרונה ובדיקות קודמות, ויש כפתור להרצת בדיקה.
- אפשרות ב-Apple Home: מתג **Speed Test** שמריץ בדיקה, וחיישנים **Download** ו-**Upload** עם המהירות ב-Mbps (מופיעה כ-lux). ברירת המחדל: בדיקה כל 12 שעות.

## 1.9.0

- New **Internet** sensor in Apple Home: closed while the internet works, open while it is down. Turn on notifications for it in the Home app to hear about every outage.
- Every outage is logged with its start, end, length and reason (provider connection down, no internet through the provider, or router not answering). See it in the new **Internet** box of the settings screen.
- Optional: restart the router automatically when the internet has been down for a set number of minutes.
- חדש: חיישן **אינטרנט** ב-Apple Home. סגור כשיש אינטרנט, פתוח כשהאינטרנט נופל. מפעילים לו התראות באפליקציית הבית כדי לדעת על כל נפילה.
- כל נפילה נרשמת עם שעת התחלה, שעת סיום, משך וסיבה. היומן נמצא בתיבה **אינטרנט** החדשה במסך ההגדרות.
- אפשרות: הפעלה מחדש אוטומטית של הראוטר כשהאינטרנט נפל כבר מספר דקות שבוחרים.

## 1.8.2

- New versions are published to npm straight from GitHub (verified, with provenance). Nothing changes in the plugin itself.
- גרסאות חדשות מתפרסמות ל‑npm ישירות מ‑GitHub (מאומת, עם מקור מוצהר). בפלאגין עצמו לא השתנה כלום.

## 1.8.1

- A device that reports no name is listed as "No name" with its IP address, so it can be found and named.
- `node cli.js <router> device <MAC, IP or name>` prints everything the router knows about a device.

## 1.8.0

- New device list: every device has an icon, its name, and how it is connected (IP, Wi-Fi band or cable, and the Velop node). Filters for all, connected, not connected and in Apple Home. Tap a device for its details: icon, In Apple Home, name on the router, fixed IP, MAC and maker.
- Icons: guessed from the device's name and what it reports, and can be changed to any emoji. Shown on the settings screen only.
- New parental controls cards: what the router is doing now, switches as on/off tiles, schedules added with one tap (Bedtime, School, Homework, Dinner, Custom), and a chart of the week.
- The "One tile for everything" choice moved to More options.

## 1.7.4

- donation link (PayPal)

## 1.7.3

- The device list now shows every device, including the ones already in Apple Home, which appear ticked. Unticking removes a device from Apple Home. Before, those devices were missing from the list, which made connected devices look as if they were not there.

## 1.7.2

- The fixed IP list starts with only the addresses whose device is not connected. The connected ones are one tap away.

## 1.7.1

- The fixed IP list is split into "Not connected" and "Connected", so it is clear which addresses the release-all button affects.
- The device list says how many devices it is showing out of how many, and that devices already in Apple Home are listed separately.

## 1.7.0

- The settings screen is now in English by default, with a Language menu to switch to Hebrew. It no longer follows the language of the Homebridge UI.
- The description states plainly that the plugin has been tested on the Linksys Velop MX4200 only.

## 1.6.0

- Overview of every fixed IP address on the router, with the ones whose device is not connected (or no longer known) listed first, so old ones can be found and released.

## 1.5.0

- Clean up old devices: remove devices that are no longer connected from the router's list, with a preview of what will be removed.

## 1.4.0

- Every device in the settings screen shows whether its IP address is fixed or changing.
- Keep a device's current IP address fixed (a DHCP reservation on the router), or release it, from the same screen.

## 1.3.0

- Rename the devices on the router from the settings screen: type a name next to each device and it is saved on the router right away.

## 1.2.0

- New layout option: one tile for everything. All switches and sensors sit inside a single tile in the Home app instead of one tile per device.

## 1.1.0

- New settings screen: the plugin reads the devices from the router, shows what is connected now, and you tick the ones to add. English and Hebrew.
- Choose per device which tiles it gets: Pause, Schedule, Connected.
- Several schedules per device, each with a name, hours and days, and each with its own switch in Apple Home.
- Changing a device name or the tile words in the settings now renames the existing tiles.
- Blank rows in the settings no longer produce a warning.

## 1.0.0

- Pause switch, Schedule switch and Connected sensor for every device under Linksys Parental Controls.
- Optional Restart Router switch.
- Devices can be grouped (cable + Wi-Fi address of one device), renamed, hidden or given a fixed schedule.
- Tested on the Linksys Velop MX4200 only.
