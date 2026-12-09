# Proposal: "What changed" since your last visit

> Status: **Proposal**, not built. Written 2026-12-09. Needs a decision on what is stored (§5)
> before any work starts.

## 1. The problem

In a shared calendar other people move, cancel and add events, and nothing tells you. You notice
a moved meeting when you are in the wrong room, and a cancelled one when nobody turns up. The
calendar shows only how things are now, never what changed.

## 2. The proposal

A **"What changed"** button in the top bar, with the number of changes since your last visit. It
shows only when there is something new. It opens a panel that lists what other people changed in
the calendars you can see:

| Change    | Example line                                                             |
| --------- | ------------------------------------------------------------------------ |
| Moved     | **Planning** moved: ~~Tue 10:00~~ → Wed 14:00 · Sam Lee · Team · 2 h ago |
| Cancelled | **Vendor demo**, Tue 12:00 – 13:30, cancelled · Bob · Sales · 5 h ago    |
| Added     | **Team lunch**, Fri 15:00 – 16:30, added · Carol · Team · yesterday      |
| Edited    | **Design review**: place Room 1 → Room 42 · Sam Lee · yesterday          |

- A line opens the event at its date; a deleted event shows its last known details.
- In the calendar itself, events changed since your last visit get an outline, with the same
  information in the panel (the outline is never the only sign).
- "Mark all seen" clears the list; opening a line marks that one.
- **"Last visit" belongs to your account**, so it is the same on every device.
- Changes older than **30 days** drop off.
- On a phone the button is an icon in the same place and the panel opens as a bottom sheet.

**Not listed:** your own changes (also not those made on your phone), changes in subscriptions
and external accounts, and anything in a calendar you see as "Busy times only" or not at all.

A mockup was shown in the chat of 2026-12-09: the week view with outlined events and the panel on
the right.

## 3. Why it fits the code

- **Every event write passes one place.** The web app's CalDAV client and calendar apps on
  phones and desktops all write through the gateway (`server/utils/gateway/gateway.ts`). There
  the user, the method (`PUT`, `DELETE`, `MOVE`), the path and the body are known, and so is
  Radicale's answer. The server's own writers (sharing, resource blocks, organization calendars)
  never write people's events.
- **The server can read iCalendar.** `server/utils/resources/reconcile.ts` already uses the
  browser's reader (`readCalendarObject`), so a `PUT` body becomes title, time, place and status
  without new code or a new dependency.
- **Shared calendars have one id for everybody.** A calendar shared with someone is named
  `shared-<id>…` in their home (`shared/utils/shared-calendar-name.ts`), `<id>` being the
  calendar of the access page. A change is stored under that id, and each person's browser finds
  it in their own list.
- **Who may see what is known.** The access rules (`calendar_acl`: free_busy, read, write; groups)
  and the "Busy times only" check (`server/utils/sharing/busy-view.ts`) decide which changes a
  person is shown.
- **Only shared calendars are recorded.** Somebody else can only change a calendar that is shared
  with them, so a private calendar costs nothing.

## 4. How it would work

1. **Gateway hook.** After a successful `PUT`, `DELETE` or `MOVE` on a shared calendar, the gateway
   writes a journal entry: who, which calendar, which event (UID), what kind of change, when, and
   (option A, §5) a short summary of the event before and after. For "before", it reads the old
   version from Radicale first, only for edits and deletes in shared calendars.
2. **Journal.** A new table, kept for 30 days by a cleanup job (the server plugins already run jobs
   on a timer), and the time of your last visit on your account. One migration.
3. **API.** `GET /api/changes` (the changes since your last visit that you may see) and
   `POST /api/changes/seen`.
4. **Browser.** The button, the panel, the outlines, German texts, and the "jump to event".
5. **Grouping.** A move to another calendar (a copy and a delete with the same UID) shows as one
   "moved to Home". A bulk import shows as one line ("Sam added 120 events to Team"). A change to
   a repeating series reads "series changed: time 09:00 → 10:00".

## 5. Decision needed: what is stored

The same example under both options: on Monday Sam moves **Planning** from Tue 10:00 to Wed 14:00;
on Wednesday Sam moves it again, to Thu 9:00. You look on Thursday.

|                         | A: before and after                                | B: no content                                      |
| ----------------------- | -------------------------------------------------- | -------------------------------------------------- |
| Stored per change       | "Planning, Tue 10:00 → Wed 14:00, by Sam, Monday"  | "event #a1b2 in Team changed by Sam, Monday"       |
| The panel shows         | "Planning moved: ~~Tue 10:00~~ → Thu 9:00, by Sam" | "Planning changed by Sam", as it is now (Thu 9:00) |
| If Sam deleted it       | "Planning (Tue 10:00) cancelled by Sam"            | "An event in Team was deleted by Sam" (no title)   |
| Event content on server | Titles, times and places for 30 days               | None                                               |

**A** is what makes the feature useful: it says what was moved or deleted and from where. It
breaks a rule of the design (§7): "Events are read live and no long-lived copy is kept." The copy
would be small, kept for 30 days, and shown only to people who may read the calendar anyway; it
belongs in the backup and in the security review.

**B** keeps the rule, but can only say _that_ something changed, and for a deletion not even what.

Recommendation: **A**, with the rule in §7 changed to say what is kept and for how long.

## 6. Costs and limits

- One extra read from Radicale per edit or delete in a shared calendar (a few milliseconds).
- `PUT` bodies are held in memory to read them; they are capped at 10 MB already, and the gateway
  already holds a body that comes without a length.
- External accounts and subscriptions are not written through the gateway, so they are not covered.
- If an operator lets other clients reach Radicale directly (not the bundled setup, where it is
  on a private network), those writes are missed.

## 7. Open questions

1. Button in the top bar (as proposed), or a section at the top of the sidebar?
2. Leave out your own changes made on other devices? (Proposed: yes.)
3. Also report changes to events you are invited to in other people's calendars? (Proposed: later.)
4. 30 days of history: enough, too much?

## 8. Done when

- A change by another person in a shared calendar appears in the panel of everyone who may read
  that calendar, with who, when and (option A) before → after; nobody else sees it.
- Moves between calendars, imports and series changes are grouped as in §4.
- "Mark all seen" and the last visit work across devices; entries expire after 30 days.
- Gateway, unit, e2e (axe, contrast, tap targets) and live tests pass; the panel works with a
  keyboard and a screen reader, on a phone and a desktop.
- The size is about that of the resource approval work (migration, gateway hook, two routes, UI).
