<p align="center"><img src="icon-512.png" width="120" alt=""></p>

# homebridge-linksys-velop

[![verified-by-homebridge](https://img.shields.io/badge/homebridge-verified-blueviolet?color=%23491F59&style=flat)](https://github.com/homebridge/homebridge/wiki/Verified-Plugins)

[![Donate](https://img.shields.io/badge/Donate-PayPal-blue?logo=paypal)](https://paypal.me/orenasher)

Linksys Velop parental controls in Apple Home.

Pause a child's device from the Home app, from Siri or from an automation,
switch its bedtime schedule on or off, and see whether the device is connected.

**Tested on the Linksys Velop MX4200 only.** The plugin talks to the router with the
same local protocol the Linksys app uses (JNAP). Other Velop and Linksys Smart Wi-Fi
models use that protocol too and may work, but none of them has been tested.

- No cloud account. The plugin only talks to the router on your own network.
- No dependencies, and nothing to set up outside Homebridge.
- Pick devices from a list of what is on your network. No MAC addresses to type.
- Works side by side with the Linksys app: a change made in either place shows up in the other.

<!-- community-links:start -->
<div align="center">

<a href="https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M"><img alt="Follow the WhatsApp channel" src="https://img.shields.io/badge/Follow%20the%20WhatsApp%20channel-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" height="64"></a>

<h3>Apple Home Israel · בית חכם</h3>

<b>New plugins, updates and smart-home tips – first on the WhatsApp channel</b><br>
<b>פלאגינים חדשים, עדכונים וטיפים לבית החכם – קודם כל בערוץ הוואטסאפ</b>

<a href="https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M"><b>👈 לחצו כאן ועקבו אחרי הערוץ בוואטסאפ 👉</b></a>

<a href="https://chat.whatsapp.com/CeHGsakbDbu6c12ygPSpp5"><img alt="WhatsApp community" src="https://img.shields.io/badge/WhatsApp%20community-128C7E?style=for-the-badge&logo=whatsapp&logoColor=white"></a>
<a href="https://www.facebook.com/share/g/1DbzBW7MWB/"><img alt="Facebook group" src="https://img.shields.io/badge/Facebook%20group-1877F2?style=for-the-badge&logo=facebook&logoColor=white"></a>
<a href="https://www.facebook.com/share/18DkzAx47R/"><img alt="Facebook page" src="https://img.shields.io/badge/Facebook%20page-0866FF?style=for-the-badge&logo=facebook&logoColor=white"></a>
<a href="https://t.me/homekitisrael"><img alt="Telegram" src="https://img.shields.io/badge/Telegram-229ED9?style=for-the-badge&logo=telegram&logoColor=white"></a>
<a href="https://www.instagram.com/homekitisrael"><img alt="Instagram" src="https://img.shields.io/badge/Instagram-E4405F?style=for-the-badge&logo=instagram&logoColor=white"></a>
<a href="https://www.tiktok.com/@homekitisrael"><img alt="TikTok" src="https://img.shields.io/badge/TikTok-000000?style=for-the-badge&logo=tiktok&logoColor=white"></a>

</div>
<!-- community-links:end -->

## What you get in Apple Home

For every device you choose:

| Tile | What it does |
| --- | --- |
| **Pause** switch | On = the device has no internet (the same as *Pause* in the Linksys app). Off = internet is back. |
| **Schedule** switch | On = the device follows its pause schedule, for example "pauses at 22:00". Off = no schedule. A device can have several schedules, each with its own switch. |
| **Connected** sensor | Shows whether the device is connected to the network right now. |

Optionally, a **Restart Router** switch, an **Internet** sensor, a **Speed Test** and **Security alerts**.

## Internet sensor

An **Internet** sensor in Apple Home tells you when the home internet goes down and
when it comes back.

- **Closed** while the internet works, **open** while it is down. In the Home app,
  turn on notifications for the sensor to get an alert on every outage and when it ends.
- Every 30 seconds the plugin checks that a few well-known public servers (Cloudflare,
  Google, Quad9, OpenDNS) answer. A failed check is repeated twice before it counts,
  so a single lost packet does not set off an alert.
- When the internet goes down, the router is asked why: its connection to the
  provider is down, it is connected to the provider but the internet does not answer,
  or the router itself does not answer.
- Every outage is logged with its start, end, length and reason. The log is in the
  **Internet** box of the settings screen, with a summary of the last 7 days.
- Optional: restart the router automatically when the internet has been down for a
  set number of minutes. It restarts once per outage.

To turn it on: open the plugin settings, open **Internet**, turn on **Internet sensor
in Apple Home**, tap Save and restart Homebridge.

## Speed test

The router can test the speed of the internet connection itself, the same test as in
the Linksys app.

- In the settings screen, open **Internet speed** to see the last result (download,
  upload, latency), earlier tests, and a **Run a speed test** button.
- Turn on **Speed test in Apple Home** to get a **Speed Test** switch that runs a test,
  and **Download** and **Upload** sensors with the speed in Mbps. Apple Home has no
  speed sensor, so they are light sensors: the number shown as lux is the speed in Mbps.
- The test runs every 12 hours by default. It can run every 3, 6 or 24 hours, or only
  when asked.
- From the command line: `node cli.js <router-ip> speedtest`.

## Security alerts

A **Security** tile in Apple Home with a separate sensor for each kind of alert, so you
can tell them apart, give each its own notification and build an automation on each one
(a WhatsApp message, a HomePod announcement, turning on the lights).

| Sensor | Goes off when |
| --- | --- |
| **Unknown Device** | A device the plugin has never seen connects to your network (Wi-Fi or cable, and optionally the guest network). |
| **Network Scan** | Something on your network knocks on a decoy port on the Homebridge machine. Nothing in a normal home uses these ports, so this is a device looking for a way in: an intruder on your Wi-Fi or an infected device. |
| **Login Attempt** | Someone types wrong passwords over SSH to the Homebridge machine again and again, or logs in over SSH from outside the home. |
| **Router Settings Changed** | A security setting on the router changes: port forwarding (a port opened to the internet), DMZ, UPnP, firewall, remote management, DNS servers, Wi-Fi security, the guest network, WPS or automatic updates. |
| **Router Impersonation** | Another device starts answering for the router's address. That is how a man-in-the-middle attack (ARP spoofing) reads the traffic of the home. |
| **Rogue DHCP Server** | A second device on the network hands out addresses, so it can route your devices through itself. |
| **Router Update Available** | On while a firmware update for the router is waiting to be installed. |
| **Homebridge UI Login** | Wrong passwords on the Homebridge UI login page again and again, or the UI locks a user out. |
| **Dangerous Site** | A device tries to reach a malware, phishing or scam site. Needs AdGuard Home or Pi-hole on your network. |

The sensor names can be in English or in Hebrew (מכשיר לא מוכר, סריקת רשת, ניסיון התחברות,
שינוי בהגדרות הראוטר, התחזות לראוטר, שרת DHCP זר, עדכון לראוטר, כניסה ל Homebridge UI, אתר מסוכן). They are motion sensors by default (contact or occupancy can be chosen)
and stay set off for 60 seconds.

### Setting it up, step by step

1. Open the plugin settings and the **Security alerts** box.
2. Turn on **Security alerts in Apple Home**. Every alert is on; turn off any you don't want.
   For **Dangerous sites**, choose AdGuard Home or Pi-hole and enter its address and password.
3. Choose the language of the sensor names.
4. Tap **Save** and restart Homebridge.
5. In the Home app, open each sensor's settings and turn on **Notifications**. Then add automations if you like.

### How each alert works

- **Unknown device.** The first time it runs, every device the router already knows is
  trusted. From then on, a new device that connects sets off the sensor (once per device,
  and again after 12 hours if it is still unknown). Devices in Apple Home are always trusted.
  In the **Security alerts** box tap **I know this device** (or **Trust all of them**) and it
  stops alerting, within a minute and without a restart.
  Phones that change their Wi-Fi address on their own (*Private Wi-Fi Address* set to
  *Rotating* on iPhone) can show up as new: set it to *Fixed* for your home network.
- **Network scan.** The plugin listens on ports 2323, 3389 and 5900 (changeable). Any
  connection to them is an alert with the address and the name of the device that tried.
  If one of your own apps scans the network on purpose (Fing, for example), tap
  **Ignore this address**. Ports below 1024 cannot be used, because Homebridge does not run as root.
- **Login attempts.** The plugin follows the SSH log of the Homebridge machine
  (`/var/log/auth.log`, or the system journal). 3 wrong passwords from one address within
  10 minutes set off the sensor (changeable), as does any successful login from an address
  outside the home. If the settings screen says there is no permission to read the log, run
  this once in the Homebridge UI terminal and restart Homebridge:
  `sudo usermod -aG systemd-journal,adm homebridge`
- **Router settings.** Every 5 minutes (changeable) the plugin reads the router's security
  settings and compares them with the last reading. Wi-Fi passwords and other secrets are never
  read into the log or saved. If you made the change yourself, ignore the alert.
  `node cli.js <router-ip> security` shows exactly what is watched on your router.
- **Router impersonation.** The plugin talks to the router every few seconds, so this machine always
  knows which network card answers for the router's address. The first one seen (and any Velop node)
  is the real router. If another card takes over, the sensor goes off with that device's address and name.
- **Rogue DHCP server.** Two checks. Every device connected to the router must have an address from the
  router's own network; one that does not got it from someone else. And every 15 minutes the plugin asks
  for an address and sees who answers (nothing is leased). The second check needs permission to use
  port 68; without it only the first one runs, and the settings screen shows the one-time command that
  allows it.
- **Router update available.** Read from the router (every mesh node). The sensor stays on until the
  update is installed. Turning off automatic updates on the router is also a **Router Settings Changed** alert.
- **Homebridge UI logins.** The plugin reads the Homebridge log for the UI's own messages about wrong
  passwords. 3 within 10 minutes (the same number as for SSH) set off the sensor, and so does a lockout.
  The Homebridge UI does not log the address of whoever tried.
- **Dangerous sites.** The plugin reads the blocked requests of AdGuard Home or Pi-hole (version 6) every
  minute. Only blocks by a security list count: AdGuard's *Browsing security*, or a block list whose name
  says malware, phishing, scam, threat, abuse and so on. Ad blocking never sets it off. Turn on *Browsing
  security* in AdGuard Home, or add a security list to Pi-hole (for example URLhaus or Phishing Army).
  Your devices must use AdGuard Home or Pi-hole as their DNS server (set it in the router's DHCP settings).

Every alert is kept in a list in the **Security alerts** box, with the time and the details,
and is written to the Homebridge log as `SECURITY ALERT: ...`.

What this does not do: it cannot see attacks that the router blocks on its own, and it does
not replace the basics: a strong router admin password, a WPA2/WPA3 Wi-Fi password, router
firmware updates, and UPnP and remote management turned off when you don't need them.

## Choosing devices

The settings screen in the Homebridge UI reads the list of devices from the router.

**Devices on your network**, at the bottom of the screen, opens with a tap on its arrow and shows every device the router knows, each with an icon,
its name, and how it is connected right now: IP address, Wi-Fi band or cable, and the
Velop node it is connected to. Filters at the top show all devices, only the connected
ones, only the ones that are not connected, or only the ones in Apple Home. The search
box looks through names, IP and MAC addresses.

Tap a device to open its details. There you can:

- choose its **icon**,
- turn **In Apple Home** on or off,
- change its **name on the router**,
- keep its IP fixed or release it (see below),
- see its MAC address, maker and connection.

**Parental controls in Apple Home** at the top lists the devices that are in Apple
Home. Each card shows what the router is doing for the device right now (internet on,
paused, or on a schedule) and which tiles it has. Tap a card to:

1. Turn the **Pause switch**, **Schedule switches** and **Connected sensor** on or off.
2. Add schedules with one tap: **Bedtime** (22:00 to 07:00), **School** (08:00 to
   13:00 on school days), **Homework** (16:00 to 18:00), **Dinner** (19:00 to 20:00),
   or **Custom**. Then change the times and days as you like.
3. See the whole week as a chart: red is no internet.

Devices that are already under **Parental Controls** in the Linksys app are added
automatically.

### Keeping device names

Sometimes the router drops a name you gave a device. Turn on **Keep device names** in
**More options** and the plugin remembers every name by MAC address (in
`linksys-velop-names.json`) and writes it back when the router loses it, at most once an
hour per device. The log shows when that happens. To remove a name for good, clear it in
the device's details on this screen, not in the Linksys app. Off by default.

### Connection history

Every device in the list has a **Connected time** chart in its details, built from the
router's device list that the plugin reads every 15 seconds.

- **The day:** a 24-hour bar, green when the device was connected. Use the arrows (or tap
  a column below) to look at earlier days, up to a month back.
- **7 or 30 days:** one column per day, showing how many hours the device was connected,
  and the daily average.
- Striped means there is no data: Homebridge was not running then.
- Devices that are not connected show when they were last seen, right in the list.

The history starts when you install this version and is kept for 31 days, in
`linksys-velop-history.json` in the Homebridge storage folder. The router does not report
how much data each device uses, so the charts show connected time only. A phone that
changes its private Wi-Fi address appears to the router as a new device, with a new
history. To turn it off: **More options** → untick **Keep a connection history**.

### Icons

Every device gets an icon that the plugin guesses from its name and from what the
device reports about itself: 📱 phones, 📺 TVs, 🎮 consoles, 💡 lights, 🔌 smart plugs,
❄️ air conditioners and so on. To change it, tap the icon (or **Choose icon** in the
device's details) and pick an emoji, or type any emoji you like. **Automatic** goes back
to the guess. Icons are stored in the plugin settings (`icons`).

Icons appear on the settings screen only. Apple Home does not allow emoji in the
names of tiles.

### Renaming devices on the router

The settings screen can also rename devices on the router itself, which is much
quicker than doing it one device at a time in the Linksys app. Open a device, type a
name in **Name on the router** and leave the field. The name is saved on the router
straight away and shows in the Linksys app. Leaving the field empty goes back to the
name the device reports itself.

These are the router's names. The names of the tiles in Apple Home are set
separately, in each device's card.

### Fixed IP addresses

A device's details show a small label next to its address: **fixed IP** when the
router always gives it the same address (a DHCP reservation), **changing IP** when
it does not. 📌 in the list marks the devices with a fixed IP. **Keep this IP** makes
the address the device has right now permanent, and **Release IP** lets it change again.

- A device has to be connected to be given a fixed address, because the address it
  has now is the one that is kept.
- The router stores this list inside its network settings and only accepts the whole
  block at once. The plugin sends everything else back exactly as it read it, and
  reads the list again afterwards to show what the router really stored.
- Taps made close together are written to the router in one go.
- The router labels each reservation with a host-name style name (letters, digits
  and dashes). The plugin derives it from the name the device reports.

**Fixed IP addresses** further down the screen lists every address the router keeps
fixed. It starts with the ones whose device is not connected, or no longer known to
the router at all; the connected ones are one tap away. Release them one by one, or release all the
unconnected ones together. Releasing only frees the address; the device is not
removed. A router cannot tell how long a device has been away, so check the list
before releasing: something that is merely switched off looks the same as something
that is long gone.

### Cleaning up old devices

A router remembers every device it has ever seen, so the list fills up with old
phones, guests and devices that changed their private Wi-Fi address. **Clean up old
devices** lists the ones that are not connected and can be forgotten, and removes
the ticked ones from the router.

- Never offered for removal: devices that are connected, have a fixed IP, are under
  Parental Controls, or are in Apple Home. The router itself also refuses to remove
  a connected device.
- Devices you gave a name are listed but not ticked, so they stay unless you tick them.
- The button asks for a second tap before anything is removed. It cannot be undone,
  but a removed device that connects again simply shows up as a new device.

### One tile or many

By default every device is its own tile in the Home app. If that is too many tiles,
choose **One tile for everything** in the settings: all switches and sensors then
sit inside a single tile, and you open it to reach a single switch.

- Tapping the icon of that tile switches everything in it at once.
- The Restart Router switch always stays a separate tile, so it cannot be hit by accident.
- Changing the layout creates new tiles: rooms, names and automations set in the Home app have to be set again.
- HomeKit allows about 100 switches and sensors in one tile. Give devices fewer tiles if you run into that.

### How Pause and Schedule work together

- Turning **Pause** off puts the device back on whatever schedules are switched on, or fully online if none are.
- Flipping a **Schedule** switch while the device is paused does not lift the pause. It only decides what happens when the pause ends.

### Schedules

There are two ways a device can be scheduled:

- **The schedule from the Linksys app.** If you set no schedules in the plugin, the
  device gets a single **Schedule** switch that turns the schedule from the Linksys
  app on and off. The router forgets that schedule while the device is paused; the
  plugin remembers it and puts it back. A device with no known schedule uses the
  default from the settings (22:00 to 06:00).
- **Schedules set in the plugin.** Add one or more schedules to a device in the
  settings screen, each with a name, a time range and the days it applies to, for
  example "Night" 22:00 to 06:00 every day and "Homework" 16:00 to 18:00 Sunday to
  Thursday. Each one gets its own switch in Apple Home, named after the schedule.
  The internet is blocked whenever any schedule that is switched on blocks it.

Schedules set in the plugin replace the one in the Linksys app for that device: if
the schedule is changed elsewhere, the plugin puts its own back. A pause made in the
Linksys app is always respected. Times are in whole or half hours. A range that
crosses midnight belongs to the day it starts on.

### Ideas for automations

- Pause every console when the last parent leaves home.
- Turn the **Schedule** switch off on Friday evening and back on on Saturday night.
- "Hey Siri, turn on PlayStation Pause."
- Get a notification when a console connects to the network.

## Install

Search for **Linksys Velop** in the Homebridge UI plugin tab, or:

```sh
npm install -g homebridge-linksys-velop
```

Then open the plugin settings and fill in:

- **Router address**: the IP address of the main Velop node (the one connected to the modem). The Linksys app shows it under the node's details; it is usually also your network's gateway address.
- **Router admin password**: the password used to manage the router. This is not the Wi-Fi password and not your Linksys cloud account password.

Tap **Find devices**, open the devices you want and turn on **In Apple Home**, save,
and restart Homebridge.
The settings screen is in English by default. The **Language** menu at the top switches it to
any of 14 languages: 🇺🇸 English, 🇮🇱 עברית, 🇸🇦 العربية, 🇫🇷 Français, 🇩🇪 Deutsch, 🇪🇸 Español,
🇧🇷 Português, 🇷🇺 Русский, 🇺🇦 Українська, 🇬🇷 Ελληνικά, 🇬🇪 ქართული, 🇮🇳 हिन्दी, 🇨🇳 中文 and 🇯🇵 日本語.
Hebrew and Arabic are shown right to left. The choice is saved with the plugin settings.


> 📢 **Stay updated:** [follow the WhatsApp channel](https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M) for new plugins and updates first. Need help? Ask in the [WhatsApp community](https://chat.whatsapp.com/CeHGsakbDbu6c12ygPSpp5), the [Facebook group](https://www.facebook.com/share/g/1DbzBW7MWB/) or on [Telegram](https://t.me/homekitisrael). Also on [Instagram](https://www.instagram.com/homekitisrael) and [TikTok](https://www.tiktok.com/@homekitisrael).

## Settings

```json
{
  "platform": "LinksysVelop",
  "name": "Linksys Velop",
  "host": "192.168.1.1",
  "password": "router admin password"
}
```

Everything else is optional:

| Setting | Default | Meaning |
| --- | --- | --- |
| `language` | `"en"` | Language of the settings screen: `en`, `he`, `ar`, `fr`, `de`, `es`, `pt`, `ru`, `uk`, `el`, `ka`, `hi`, `zh` or `ja`. |
| `autoDiscover` | `true` | Add every device that has a parental-control rule on the router. |
| `grouping` | `"device"` | `"device"`: one tile per device. `"single"`: one tile for everything. |
| `groupName` | plugin name | Name of the single tile. |
| `pauseSwitches`, `scheduleSwitches`, `presenceSensors` | `true` | Which tiles each device gets. |
| `rebootSwitch` | `false` | Add a switch that restarts the router. |
| `pauseSwitchMode` | `"pause"` | `"pause"`: on = internet paused. `"internet"`: on = internet allowed. |
| `presenceSensorType` | `"occupancy"` | `"occupancy"`, `"motion"` or `"contact"`. |
| `defaultPauseStart`, `defaultPauseEnd` | `"22:00"`, `"06:00"` | Used by the single Schedule switch for a device whose schedule is not known yet. Whole or half hours. |
| `devices` | `[]` | See below. |
| `exclude` | `[]` | MAC addresses of devices that should not appear in Apple Home. |
| `labels` | | Words used in the tile names, for example `{ "pause": "Pause", "schedule": "Schedule", "connected": "Connected" }`. Any language works. |
| `pollInterval` | `15` | Seconds between refreshes. |
| `offlineDelay` | `0` | Seconds a device must be gone before it shows as not connected. |
| `syncAppFlags` | `true` | Keep the "Paused" label in the Linksys app in step. |
| `keepNames` | `false` | Remember device names by MAC address and write a lost name back to the router. |
| `connectionHistory` | `true` | Keep a connection history for every device (charts on the settings screen). |
| `speedTest` | `false` | Add the Speed Test switch and the Download and Upload sensors. |
| `speedTestHours` | `12` | Run the speed test every this many hours. `0` = only when asked. |
| `internetSensor` | `false` | Add the Internet sensor. |
| `internetInterval` | `30` | Seconds between internet checks. |
| `internetRestartMinutes` | `0` | Restart the router when the internet has been down this many minutes. `0` = never. |
| `internetTargets` | | Servers used for the check, as `"host:port"`. Default: `1.1.1.1:443`, `8.8.8.8:443`, `9.9.9.9:443`, `208.67.222.222:443`. |
| `icons` | | Icons on the settings screen, by MAC address, for example `{ "AA:BB:CC:DD:EE:FF": "🎮" }`. Set from the settings screen. |

### The `devices` list

The settings screen writes this list for you. By hand it looks like this:

```json
"devices": [
  {
    "name": "Living room console",
    "macs": ["AA:BB:CC:DD:EE:01", "AA:BB:CC:DD:EE:02"],
    "schedules": [
      { "id": "night", "name": "Night", "start": "22:00", "end": "06:00" },
      { "id": "homework", "name": "Homework", "start": "16:00", "end": "18:00",
        "days": ["sunday", "monday", "tuesday", "wednesday", "thursday"] }
    ]
  },
  {
    "name": "Dad's phone",
    "macs": ["AA:BB:CC:DD:EE:03"],
    "pauseSwitch": false,
    "scheduleSwitch": false
  }
]
```

- **`macs`**: a games console has one MAC address for cable and another for Wi-Fi.
  If only one of them is paused, the child can switch to the other. List both and
  they are paused, resumed and scheduled together. The first address identifies the
  device in Apple Home, so add new addresses after it.
- **`pauseSwitch`, `scheduleSwitch`, `presenceSensor`**: which tiles this device gets.
  With `scheduleSwitch` off, schedules set in the plugin always apply.
- **`schedules`**: see *Schedules* above. `days` left out means every day. `id` keeps
  the switch the same in Apple Home when you rename a schedule.
- A device that is not under Parental Controls yet gets its rule on the router the
  first time it is paused or scheduled. The router allows 14 rules.

## Good to know

- **Phones with a private Wi-Fi address.** iPhones, iPads and Android phones can use
  a random MAC address per network. The router then sees a "new" device and the rule
  no longer matches. Turn off *Private Wi-Fi Address* for your home network on any
  device you want to control.
- **Backups.** The remembered schedules are stored in `linksys-velop.json` in the
  Homebridge storage folder, which is part of a normal Homebridge backup.
- **Renaming.** Rename tiles in the Home app, or change the device name in the plugin
  settings. A name set in the Home app is kept until you change the name in the
  plugin settings again.
- **The router password** is stored in the Homebridge `config.json`, like any other
  plugin credential.
- **This is not an official Linksys API.** A firmware update could change it.
- **Restarting the router** takes the network, and Homebridge's connection to it,
  down for a few minutes. The plugin reconnects by itself.

## Checking the connection without Homebridge

The package includes a small command-line tool:

```sh
node cli.js 192.168.1.1 status
node cli.js 192.168.1.1 pause AA:BB:CC:DD:EE:01
node cli.js 192.168.1.1 resume AA:BB:CC:DD:EE:01 22:00 06:00
node cli.js 192.168.1.1 security
```

It asks for the admin password without showing it. `resume` without times removes
every restriction from the device. `security` prints the router security settings the
security alerts watch (passwords left out).

## Development

```sh
npm test
```

The tests run the plugin against a mock router and need nothing but Node.js.

## מדריך בעברית

הפלאגין מביא את בקרת ההורים של Linksys Velop ל-Apple Home: השהיית אינטרנט למכשיר,
תזמונים, חיישן שמראה אם המכשיר מחובר, מתג להפעלה מחדש של הראוטר, והתראות אבטחה.
**נבדק על Linksys Velop MX4200 בלבד.**

### התקנה, שלב אחר שלב

1. ב-Homebridge UI, בלשונית התוספים, מחפשים **Linksys Velop** ומתקינים.
2. פותחים את הגדרות הפלאגין. בראש המסך, בתפריט **Language**, בוחרים **🇮🇱 עברית**. יש בתפריט 14 שפות: אנגלית (ברירת המחדל), עברית, ערבית, צרפתית, גרמנית, ספרדית, פורטוגזית, רוסית, אוקראינית, יוונית, גאורגית, הינדית, סינית ויפנית.
3. ממלאים את **כתובת הראוטר** (כתובת ה-IP של הנקודה הראשית) ואת **סיסמת הניהול של הראוטר**. זו לא סיסמת ה-Wi-Fi.
4. לוחצים **מצא מכשירים**.
5. ברשימה **המכשירים ברשת שלך** לוחצים על מכשיר ומפעילים **ב-Apple Home**.
6. לוחצים **שמור** ומפעילים מחדש את Homebridge.


> 📢 **רוצים להתעדכן?** [עקבו אחרי ערוץ הוואטסאפ](https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M) – פלאגינים חדשים ועדכונים קודם כל שם. צריכים עזרה? שאלו ב[קהילת הוואטסאפ](https://chat.whatsapp.com/CeHGsakbDbu6c12ygPSpp5), ב[קבוצת הפייסבוק](https://www.facebook.com/share/g/1DbzBW7MWB/) או ב[טלגרם](https://t.me/homekitisrael). עקבו גם ב[אינסטגרם](https://www.instagram.com/homekitisrael) וב[טיקטוק](https://www.tiktok.com/@homekitisrael).

### רשימת המכשירים

- הרשימה נמצאת בתחתית מסך ההגדרות וסגורה כברירת מחדל. לוחצים על החץ ב-**המכשירים ברשת שלך** כדי לפתוח אותה.
- כל מכשיר מופיע עם אייקון, שם, ונקודה ירוקה כשהוא מחובר.
- מתחת לשם: כתובת ה-IP, סוג החיבור (Wi-Fi עם התדר, או כבל), והנקודה שאליה הוא מחובר.
- בראש הרשימה יש סינון: **הכול**, **מחוברים**, **לא מחוברים**, **🏠 בבית** (המכשירים שב-Apple Home).
- 🏠 ליד מכשיר: הוא ב-Apple Home. 📌: יש לו IP קבוע.
- לחיצה על מכשיר פותחת את הפרטים שלו: אייקון, הוספה ל-Apple Home, שם בראוטר, IP קבוע, כתובת MAC ויצרן.

### שמירת שמות המכשירים

לפעמים הראוטר מאבד שם שנתת למכשיר. כדי שהשם יחזור לבד:

1. פותחים **אפשרויות נוספות** ומפעילים **שמור את שמות המכשירים**.
2. לוחצים **שמור** ומפעילים מחדש את Homebridge.

מעכשיו הפלאגין זוכר כל שם לפי כתובת ה-MAC. כשהראוטר מאבד שם, הפלאגין כותב אותו בחזרה, לכל היותר פעם בשעה לכל מכשיר, ורושם את זה ביומן. כדי למחוק שם לתמיד, מרוקנים אותו בפרטים של המכשיר במסך הזה, לא באפליקציית Linksys. כבוי כברירת מחדל.

### היסטוריית חיבור

בפרטים של כל מכשיר ברשימה יש גרף **זמן חיבור**. הוא נבנה מרשימת המכשירים של הראוטר, שהפלאגין קורא כל 15 שניות.

1. פותחים את **המכשירים ברשת שלך** ולוחצים על מכשיר.
2. **היום:** פס של 24 שעות, ירוק כשהמכשיר היה מחובר. החצים (או לחיצה על עמודה למטה) עוברים לימים קודמים, עד חודש אחורה.
3. **7 או 30 ימים:** עמודה לכל יום, עם כמה שעות המכשיר היה מחובר, וממוצע יומי.
4. מפוספס = אין נתונים, כי Homebridge לא פעל אז.
5. ליד מכשיר לא מחובר כתוב ברשימה מתי הוא נראה לאחרונה.

ההיסטוריה נאספת מהרגע שמתקינים את הגרסה הזו ונשמרת 31 יום. הראוטר לא מדווח כמה נתונים כל מכשיר צורך, לכן הגרפים מראים רק זמן חיבור. טלפון שמחליף כתובת Wi-Fi פרטית נראה לראוטר כמכשיר חדש, עם היסטוריה חדשה. לכיבוי: **אפשרויות נוספות** ← מורידים את הסימון מ-**שמור היסטוריית חיבור**.

### בחירת אייקון

1. לוחצים על האייקון של המכשיר, או על **בחר אייקון** בפרטים שלו.
2. בוחרים אימוג׳י מהלוח, או מקלידים כל אימוג׳י בתיבה.
3. **אוטומטי** מחזיר את האייקון שהפלאגין ניחש לבד.
4. לוחצים **שמור** למטה.

האייקונים מופיעים רק במסך ההגדרות. Apple Home לא מאפשר אימוג׳י בשמות של אריחים.

### בקרת הורים

בחלק **בקרת הורים ב-Apple Home** יש כרטיס לכל מכשיר. הכרטיס מראה מה הראוטר עושה
עכשיו (יש אינטרנט, מושהה, או לפי תזמון) ואילו מתגים יש למכשיר. לחיצה על הכרטיס:

1. מפעילים או מכבים את **מתג השהיה**, **מתגי תזמון** ו**חיישן מחובר**.
2. מוסיפים תזמון בלחיצה: **שינה** (22:00 עד 07:00), **בית ספר** (08:00 עד 13:00, ימים א׳ עד ה׳), **שיעורי בית** (16:00 עד 18:00), **ארוחת ערב** (19:00 עד 20:00), או **מותאם אישית**.
3. משנים שעות וימים לפי הצורך. כל תזמון מקבל מתג משלו ב-Apple Home.
4. הגרף **השבוע שלך** מראה את כל השבוע: אדום = אין אינטרנט.
5. לוחצים **שמור** ומפעילים מחדש את Homebridge.

### שינוי שם בראוטר ו-IP קבוע

1. לוחצים על מכשיר ברשימה.
2. מקלידים שם ב-**שם בראוטר** ויוצאים מהשדה. השם נשמר מיד בראוטר ומופיע גם באפליקציית Linksys.
3. **קבע את ה-IP** נותן למכשיר תמיד את הכתובת שיש לו עכשיו. **שחרר IP** מבטל את זה.

### חיישן אינטרנט

חיישן **Internet** ב-Apple Home מודיע כשהאינטרנט בבית נופל וכשהוא חוזר.

1. פותחים את הגדרות הפלאגין, ואת התיבה **אינטרנט**.
2. מפעילים **חיישן אינטרנט ב-Apple Home**.
3. אם רוצים, בוחרים אחרי כמה דקות של נפילה להפעיל מחדש את הראוטר אוטומטית (פעם אחת בכל נפילה).
4. לוחצים **שמור** ומפעילים מחדש את Homebridge.
5. באפליקציית הבית, בהגדרות החיישן, מפעילים התראות.

- **סגור** = יש אינטרנט, **פתוח** = האינטרנט נפל.
- כל 30 שניות הפלאגין בודק שכמה שרתים ציבוריים מוכרים עונים. בדיקה שנכשלה נבדקת שוב פעמיים לפני שהיא נחשבת, כדי שלא תהיה התראת שווא.
- כשהאינטרנט נופל, הפלאגין שואל את הראוטר למה: החיבור לספק נפל, מחובר לספק אבל אין אינטרנט, או שהראוטר עצמו לא עונה.
- כל נפילה נרשמת עם שעת התחלה, שעת סיום, משך וסיבה. היומן מופיע בתיבה **אינטרנט** במסך ההגדרות, עם סיכום של 7 הימים האחרונים.

### בדיקת מהירות

הראוטר יכול לבדוק בעצמו את מהירות האינטרנט, אותה בדיקה כמו באפליקציית Linksys.

1. פותחים את הגדרות הפלאגין, ואת התיבה **מהירות אינטרנט**.
2. רואים את התוצאה האחרונה (הורדה, העלאה, השהיה) ובדיקות קודמות. **בדוק מהירות עכשיו** מריץ בדיקה (בערך דקה).
3. כדי לקבל את זה ב-Apple Home, מפעילים **בדיקת מהירות ב-Apple Home** ובוחרים כל כמה זמן לבדוק (ברירת מחדל: כל 12 שעות).
4. לוחצים **שמור** ומפעילים מחדש את Homebridge.

ב-Apple Home יופיעו מתג **Speed Test** שמריץ בדיקה, וחיישנים **Download** ו-**Upload**. ל-Apple Home אין חיישן מהירות, לכן אלה חיישני אור: המספר שמופיע כ-lux הוא המהירות ב-Mbps.

### התראות אבטחה

אריח **אבטחה** ב-Apple Home עם חיישן נפרד לכל סוג התראה, כך שאפשר להבדיל ביניהן,
לקבל התראה נפרדת על כל אחת ולבנות לכל אחת אוטומציה משלה (הודעת וואטסאפ, הכרזה ב-HomePod, הדלקת אורות).

| חיישן | מתי הוא מופעל |
| --- | --- |
| **מכשיר לא מוכר** | מכשיר שהפלאגין לא ראה אף פעם מתחבר לרשת (Wi-Fi או כבל, ואם רוצים גם רשת האורחים). |
| **סריקת רשת** | מכשיר ברשת מנסה פורט מלכודת במחשב של Homebridge. אף מכשיר בבית רגיל לא משתמש בפורטים האלה, אז זה מכשיר שמחפש דרך פנימה: פורץ שנכנס ל-Wi-Fi או מכשיר נגוע. |
| **ניסיון התחברות** | מישהו מקליד שוב ושוב סיסמה שגויה ב-SSH למחשב של Homebridge, או מתחבר ב-SSH מחוץ לבית. |
| **שינוי בהגדרות הראוטר** | הגדרת אבטחה בראוטר השתנתה: הפניית פורטים (פורט שנפתח לאינטרנט), DMZ, UPnP, חומת אש, ניהול מרחוק, שרתי DNS, אבטחת ה-Wi-Fi, רשת האורחים, WPS או עדכונים אוטומטיים. |
| **התחזות לראוטר** | מכשיר אחר מתחיל לענות בשם הכתובת של הראוטר. כך עובדת מתקפת "אדם באמצע" (ARP spoofing) שקוראת את התעבורה בבית. |
| **שרת DHCP זר** | מכשיר נוסף ברשת מחלק כתובות, וכך יכול להעביר דרכו את המכשירים שלך. |
| **עדכון לראוטר** | דולק כל עוד יש עדכון קושחה לראוטר שמחכה להתקנה. |
| **כניסה ל Homebridge UI** | סיסמאות שגויות חוזרות במסך הכניסה של Homebridge UI, או משתמש שננעל. |
| **אתר מסוכן** | מכשיר מנסה להגיע לאתר נוזקה, פישינג או הונאה. דורש AdGuard Home או Pi-hole ברשת. |

שמות החיישנים יכולים להיות בעברית או באנגלית (Unknown Device, Network Scan, Login Attempt,
Router Settings Changed). ברירת המחדל: חיישני תנועה (אפשר לבחור מגע או נוכחות), שנשארים מופעלים 60 שניות.

**הפעלה, שלב אחר שלב:**

1. פותחים את הגדרות הפלאגין, ואת התיבה **התראות אבטחה**.
2. מפעילים **התראות אבטחה ב-Apple Home**. כל ההתראות דלוקות; מכבים את מה שלא רוצים.
   ל**אתרים מסוכנים** בוחרים AdGuard Home או Pi-hole וממלאים כתובת וסיסמה.
3. בוחרים את שפת שמות החיישנים.
4. לוחצים **שמור** ומפעילים מחדש את Homebridge.
5. באפליקציית הבית, בהגדרות של כל חיישן, מפעילים **התראות**. אחר כך אפשר להוסיף אוטומציות.

**איך כל התראה עובדת:**

- **מכשיר לא מוכר.** בפעם הראשונה כל המכשירים שהראוטר כבר מכיר מסומנים כמוכרים. מאז, כל מכשיר חדש שמתחבר מפעיל את החיישן (פעם אחת לכל מכשיר, ושוב אחרי 12 שעות אם הוא עדיין לא מוכר). מכשירים שב-Apple Home תמיד מוכרים. בתיבה **התראות אבטחה** לוחצים **אני מכיר את המכשיר** (או **סמן את כולם כמוכרים**) וההתראה נפסקת תוך דקה, בלי הפעלה מחדש. טלפון שמחליף כתובת Wi-Fi בעצמו (באייפון: *כתובת Wi-Fi פרטית* במצב *מתחלפת*) יכול להיראות כחדש; כדאי לקבוע אותה ל-*קבועה* ברשת של הבית.
- **סריקת רשת.** הפלאגין מאזין לפורטים 2323, 3389 ו-5900 (אפשר לשנות). כל ניסיון להתחבר אליהם הוא התראה, עם הכתובת והשם של המכשיר שניסה. אם אפליקציה שלך סורקת את הרשת בכוונה (למשל Fing), לוחצים **התעלם מהכתובת הזו**. אי אפשר להשתמש בפורטים מתחת ל-1024, כי Homebridge לא רץ כ-root.
- **ניסיונות התחברות.** הפלאגין עוקב אחרי יומן ה-SSH של המחשב של Homebridge. 3 סיסמאות שגויות מאותה כתובת תוך 10 דקות מפעילות את החיישן (אפשר לשנות), וגם כל התחברות מוצלחת מכתובת מחוץ לבית. אם מסך ההגדרות אומר שאין הרשאה לקרוא את היומן, מריצים פעם אחת ב-Terminal של Homebridge UI ומפעילים מחדש את Homebridge:
  `sudo usermod -aG systemd-journal,adm homebridge`
- **התחזות לראוטר.** הפלאגין מדבר עם הראוטר כל כמה שניות, ולכן המחשב יודע תמיד איזה כרטיס רשת עונה בשם הכתובת של הראוטר. הראשון שנראה (וכל נקודת Velop) הוא הראוטר האמיתי. אם כרטיס אחר משתלט, החיישן מופעל עם הכתובת והשם של המכשיר.
- **שרת DHCP זר.** שתי בדיקות. כל מכשיר שמחובר לראוטר צריך כתובת מהרשת של הראוטר; מכשיר עם כתובת אחרת קיבל אותה ממישהו אחר. וכל 15 דקות הפלאגין מבקש כתובת ובודק מי עונה (שום כתובת לא נתפסת). הבדיקה השנייה צריכה הרשאה לפורט 68; בלעדיה רצה רק הראשונה, ומסך ההגדרות מראה את הפקודה החד-פעמית שמאפשרת אותה.
- **עדכון לראוטר.** נקרא מהראוטר (מכל נקודה ברשת). החיישן נשאר דלוק עד שהעדכון מותקן. כיבוי העדכון האוטומטי בראוטר מפעיל גם את **שינוי בהגדרות הראוטר**.
- **כניסה ל Homebridge UI.** הפלאגין קורא ביומן של Homebridge את ההודעות של ה-UI על סיסמה שגויה. 3 תוך 10 דקות, או נעילת משתמש, מפעילים את החיישן. ה-UI לא רושם מאיזו כתובת ניסו.
- **אתרים מסוכנים.** כל דקה הפלאגין קורא את הבקשות החסומות ב-AdGuard Home או ב-Pi-hole (גרסה 6). נחשבות רק חסימות של רשימות אבטחה: *Browsing security* של AdGuard, או רשימה ששמה כולל malware, phishing, scam, threat וכדומה. חסימת פרסומות לא מפעילה את החיישן. ב-AdGuard Home מפעילים *Browsing security*, ול-Pi-hole מוסיפים רשימת אבטחה (למשל URLhaus או Phishing Army). המכשירים בבית צריכים להשתמש ב-AdGuard Home או ב-Pi-hole כשרת DNS (מגדירים בהגדרות ה-DHCP של הראוטר).
- **הגדרות הראוטר.** כל 5 דקות (אפשר לשנות) הפלאגין קורא את הגדרות האבטחה של הראוטר ומשווה לקריאה הקודמת. סיסמאות Wi-Fi וסודות אחרים אף פעם לא נשמרים. אם אתה שינית, אפשר להתעלם מההתראה.

כל התראה נשמרת ברשימה בתיבה **התראות אבטחה** עם השעה והפרטים, ונכתבת ביומן של Homebridge כ-`SECURITY ALERT: ...`.

מה זה לא עושה: הפלאגין לא רואה התקפות שהראוטר חוסם בעצמו, וזה לא מחליף את הבסיס: סיסמת ניהול חזקה לראוטר, סיסמת Wi-Fi עם WPA2/WPA3, עדכוני קושחה לראוטר, וכיבוי UPnP וניהול מרחוק כשלא צריך אותם.

### ניקוי

- **כתובות IP קבועות**: רשימת כל הכתובות הקבועות, קודם אלה של מכשירים לא מחוברים, כדי למצוא ולשחרר כתובות ישנות.
- **ניקוי מכשירים ישנים**: מחיקה של מכשירים לא מחוברים מרשימת הראוטר. מכשירים מחוברים, עם IP קבוע, בבקרת הורים או ב-Apple Home לא מוצעים למחיקה.

## Thanks

The JNAP calls were worked out with the help of
[uvjim/pyvelop](https://github.com/uvjim/pyvelop), the library behind the
Home Assistant Linksys Velop integration.

## License

MIT

## Support

If this plugin saves you time, you can buy me a coffee: [paypal.me/orenasher](https://paypal.me/orenasher). Thank you!

<!-- community-links-footer:start -->
## 📢 Community · קהילה

<div align="center">

<a href="https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M"><img alt="Follow the WhatsApp channel" src="https://img.shields.io/badge/Follow%20the%20WhatsApp%20channel-25D366?style=for-the-badge&logo=whatsapp&logoColor=white" height="64"></a>

</div>

**English** – Join **Apple Home Israel**, Israel's Apple Home community. The best way to stay in the loop is the **WhatsApp channel**: new plugins, updates and smart-home tips are posted there first.

| | Where | |
|:--:|---|---|
| ![](https://img.shields.io/badge/WhatsApp-25D366?style=flat-square&logo=whatsapp&logoColor=white) | **WhatsApp channel** – news first ⭐ | **[Follow](https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M)** |
| ![](https://img.shields.io/badge/WhatsApp-128C7E?style=flat-square&logo=whatsapp&logoColor=white) | WhatsApp community – questions and help | [Join](https://chat.whatsapp.com/CeHGsakbDbu6c12ygPSpp5) |
| ![](https://img.shields.io/badge/Facebook-1877F2?style=flat-square&logo=facebook&logoColor=white) | Facebook group – Apple HomeKit Israel | [Join](https://www.facebook.com/share/g/1DbzBW7MWB/) |
| ![](https://img.shields.io/badge/Facebook-0866FF?style=flat-square&logo=facebook&logoColor=white) | Facebook page | [Like](https://www.facebook.com/share/18DkzAx47R/) |
| ![](https://img.shields.io/badge/Telegram-229ED9?style=flat-square&logo=telegram&logoColor=white) | Telegram channel | [Join](https://t.me/homekitisrael) |
| ![](https://img.shields.io/badge/Instagram-E4405F?style=flat-square&logo=instagram&logoColor=white) | Instagram | [Follow](https://www.instagram.com/homekitisrael) |
| ![](https://img.shields.io/badge/TikTok-000000?style=flat-square&logo=tiktok&logoColor=white) | TikTok | [Follow](https://www.tiktok.com/@homekitisrael) |

**עברית** – הצטרפו ל‑**בית חכם – Apple Home Israel**, קהילת הבית החכם של אפל בישראל. הדרך הכי טובה להתעדכן היא **ערוץ הוואטסאפ**: פלאגינים חדשים, עדכונים וטיפים מתפרסמים שם קודם.

| | איפה | |
|:--:|---|---|
| ![](https://img.shields.io/badge/WhatsApp-25D366?style=flat-square&logo=whatsapp&logoColor=white) | **ערוץ הוואטסאפ** – החדשות קודם כל ⭐ | **[עקבו](https://whatsapp.com/channel/0029VaLzt1m77qVO7DFHaY2M)** |
| ![](https://img.shields.io/badge/WhatsApp-128C7E?style=flat-square&logo=whatsapp&logoColor=white) | הקהילה בוואטסאפ – שאלות ועזרה | [הצטרפו](https://chat.whatsapp.com/CeHGsakbDbu6c12ygPSpp5) |
| ![](https://img.shields.io/badge/Facebook-1877F2?style=flat-square&logo=facebook&logoColor=white) | הקבוצה בפייסבוק – Apple HomeKit ישראל | [הצטרפו](https://www.facebook.com/share/g/1DbzBW7MWB/) |
| ![](https://img.shields.io/badge/Facebook-0866FF?style=flat-square&logo=facebook&logoColor=white) | הדף בפייסבוק | [לייק](https://www.facebook.com/share/18DkzAx47R/) |
| ![](https://img.shields.io/badge/Telegram-229ED9?style=flat-square&logo=telegram&logoColor=white) | ערוץ הטלגרם | [הצטרפו](https://t.me/homekitisrael) |
| ![](https://img.shields.io/badge/Instagram-E4405F?style=flat-square&logo=instagram&logoColor=white) | אינסטגרם | [עקבו](https://www.instagram.com/homekitisrael) |
| ![](https://img.shields.io/badge/TikTok-000000?style=flat-square&logo=tiktok&logoColor=white) | טיקטוק | [עקבו](https://www.tiktok.com/@homekitisrael) |
<!-- community-links-footer:end -->
