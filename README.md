# Bible Vocab App

A free app for learning biblical vocabulary: **Hebrew for the Old Testament** and **Greek for the New Testament**, with flashcards and spaced repetition. No ads, no purchases, no account.

Status: version 1 built and tested locally (Hebrew OT and Greek NT, both counting methods, both quiz types, swipe grading, spaced repetition, offline, install). Not committed, not on GitHub, not published. Pending: Opus review, pastor's go-ahead to commit and publish.

## How people get it

- A **PWA** (progressive web app): open the web address, tap "Install app", and it lives on the phone's home screen and works offline. Nothing from the Play Store for now.
- Used by the pastor and by the public. Hosted free on GitHub Pages (to be published only with the pastor's go-ahead).

## What the app does

### 1. Choose what to study
- **By Scripture passage**, e.g. Genesis 1-11, Romans 5-8, Psalm 23.
- **By frequency**, e.g. "words used more than 25 times". The user can combine passage and frequency (e.g. Genesis 1-11, words used 10+ times).
- **Frequency is counted one of two ways, and the user chooses:**
  - **Whole corpus**: how often the word appears in the entire language corpus (all of the Hebrew OT, or all of the Greek NT).
  - **Selected passage**: how often it appears inside the passage chosen.
- Words already learned can be hidden from new-word selection.

### 2. Choose what you are tested on (user chooses)
- **Lexical form**: the dictionary form (e.g. Hebrew *bara*, Greek *lego*).
- **As it appears in the passage**: the inflected form exactly as written in the verse, shown with its verse reference and, on the back, its parsing (tense, person, number, etc.) and the lexical form.

### 3. Flashcards
- Tap the card to **flip** it.
- **Swipe right** = I knew it. **Swipe left** = I didn't. (Buttons also available for people who cannot swipe.)
- **Spaced repetition**: cards you miss come back soon; cards you know come back after longer and longer gaps (SM-2-style scheduling). A daily "due" count shows what is waiting.

### 4. Card contents (defaults chosen; easy to change)
- **Front**: the Hebrew or Greek word (lexical form or passage form, per setting 2).
- **Back**: English gloss, part of speech, frequency (whole corpus and in the selected passage), and one example verse with the word highlighted. For passage-form cards: the parsing too.
- Strong's number shown in small print. (Transliteration of dictionary forms is not in the data, so it is not offered.)
- Hebrew is shown with vowel points; right-to-left layout is handled properly.

### 5. Progress and data
- Progress is stored on the device (IndexedDB). Nothing is sent to a server unless the user chooses to sign in for sync (see "Sync" below).
- Progress can be exported/imported as a file ("Save backup file" / "Load backup file").
- Backup and restore buttons ("Export progress" / "Import progress") from day one.

### 6. Counting rules (so the numbers are honest)
- **Greek edition**: count only the words of one edition (the NA27/28 reading; TAGNT marks which edition has each word). Words found only in other editions (Byzantine, TR) are left out.
- **Hebrew**: TAHOT tags prefixes, suffixes and pronoun endings as separate items; these are folded into the main word and not counted as separate vocabulary. Ketiv/Qere pairs are counted once, using the Qere (the read form). Hebrew words added from the Greek-Bible apparatus (LXX additions) are left out.
- **Frequency "in the passage" on inflected-form cards**: counts the dictionary word (lexeme) across the passage, so frequency means the same thing in both test modes; the card also shows how many times this exact form occurs in the passage.

### 7. Language scope
- **Version 1**: Hebrew OT and Greek NT.
- **Latin Vulgate** (added, not yet published): the whole Clementine Vulgate (73 books, deuterocanon included, Vulgate chapter/verse and Psalm numbering) as a third language, `lat`. Built by `scripts/build_latin.py` from a Stanza-tagged copy of the text plus Whitaker's WORDS dictionary (see `data/LICENSES.md` for sources and the licence caveat on the Stanza model). Book ids are "L" + the usual code (`LGen`) so they do not clash with Hebrew Genesis. Latin meanings and lemmas are machine-made and the app says so. Frequencies count the whole Vulgate (OT, deuterocanon and NT together).
- **Later**: the Septuagint (LXX, Greek OT). Data model is built with a "corpus" field so the LXX drops in without a rewrite.
- **Aramaic** (parts of Daniel and Ezra): included in the Hebrew OT, marked "Aramaic" on the card. Frequencies are counted separately from Hebrew.
- **Proper names** (people and places): hidden by default, with a switch to include them.
- Textbook word lists (e.g. Mounce, Van Pelt-Pratico): not in version 1; could be added later as ready-made study sets.

### 8. Every-app requirements (pastor's standard)
- Heart **Support** button linking to Reformed Retrieval, with the standard occasional callout.
- **Google Analytics** (the pastor's tag) with a few events (cards graded, passage chosen, support clicks, app installed). Never records anything typed.
- A short **privacy note**, light/dark theme, link-preview tags, a Home button to taylordrummond.org (hidden when installed), phone-width and accessibility checks.

## Data sources and licenses (checked 2026-12-15)

**Plan: Tyndale House / STEPBible Data (CC BY 4.0) for the texts, grammar and Greek glosses; OpenScriptures Hebrew Lexicon (CC BY 4.0) for the Hebrew glosses.**

Repository: https://github.com/STEPBible/STEPBible-Data (license stated at the top of its README: **CC BY 4.0**, "include any part in any software or publications without requesting permission"). Free public distribution is allowed as long as credit is given.

| Need | File | Notes |
|---|---|---|
| Hebrew OT text, lemma, parsing, each word | TAHOT (4 files, Gen-Deu, Jos-Est, Job-Sng, Isa-Mal) | CC BY. Based on the Leningrad Codex (public domain) via OpenScriptures, morphology from ETCBC converted to OpenScriptures format |
| Greek NT text, lemma, parsing, each word | TAGNT (2 files, Mat-Jhn and Act-Rev) | CC BY. Covers NA27/28, SBLGNT, Byzantine and other editions with each word tagged |
| Hebrew and Aramaic glosses | **Not TBESH.** OpenScriptures Hebrew Lexicon (https://github.com/openscriptures/HebrewLexicon: `LexicalIndex.xml`, `AugIndex.xml`, `BrownDriverBriggs.xml`, `HebrewStrong.xml`) | TBESH's own header says its definitions come from the Abridged BDB by Online Bible (Larry Pierce, copyrighted) and "permission should be gained from Online Bible before these definitions are applied in any project", so it is not used. The OpenScriptures lexicon's home page states **CC BY 4.0**; it is built on Brown-Driver-Briggs (1906, public domain) and Strong's (public domain). Each word is matched by Strong's number and by its Hebrew letters, and the choice is checked against how the Tyndale text actually translates that word. About 80 of the commonest words have hand-written glosses (`GLOSS_OVERRIDES` in `scripts/build_data.py`) |
| Greek glosses | TBESG | CC BY. Brief definitions based on Abbott-Smith (public domain), completed with similar definitions |
| Proper names | TIPNR (optional) | CC BY |

Required credit (shown in the app's About/Privacy screen): *Data from STEPBible.org, created by Tyndale House, Cambridge, licensed CC BY 4.0.* Plus credit to OpenScriptures for the Hebrew lexicon (shown in the app's About screen).

**Notes from the license check (reviewed by a second model):**
- The repository has no LICENSE file; the CC BY 4.0 terms are in its README and in each data file's header. The headers also ask people not to post copies of the files elsewhere, so the public repo keeps only a copy of the license text in `data/`, and the build script downloads the source files fresh (they are not committed).
- TAGNT's grammar is based on James Tauber's MorphGNT (CC BY-SA) and its spellings on NA28 (copyrighted); STEPBible relicenses its tagged data as CC BY. We rely on that, and say so in the About screen.
- TTESV in the same repo is CC BY-NC. It is **excluded**.
- TBESG (Greek glosses; Abbott-Smith) and TIPNR carry CC BY 4.0 headers with no extra conditions. Its header should be re-read once more at build time.

**Why not other sources:**
- **OSHB (Open Scriptures Hebrew Bible)**: lemma and morphology CC BY 4.0, text public domain. Safe, but STEPBible already includes it and adds glosses, so one source is simpler. Kept as a fallback.
- **MorphGNT / SBLGNT**: morphology is CC BY-SA (share-alike would pull the app's data under the same terms), and the SBLGNT text itself falls under the SBLGNT license, whose terms need a closer read. Avoided for v1.
- **Septuagint (LXX)**: the free, tagged LXX is the weak spot. The CCAT/Rahlfs morphology has restrictive, non-commercial terms, and STEPBible's LXX set (TAGOT) builds its morphology on CCAT. **Do not use any LXX data until its license is checked separately.** Open Scriptures has CC BY 4.0 lemma corrections for the LXX, which may help later.
- Older STEPBible pages and one fork mention CC BY-NC. The official repository README says CC BY 4.0; before release we re-read the license file in the exact download used and keep a copy in the app's `data/` folder.

## How it is built

- Plain web app (HTML, CSS, JavaScript modules; no build tools), like Let's Sing. Lives in `web/`.
- `scripts/build_data.py` (Python, standard library only): `python scripts/build_data.py --fetch` downloads the sources into `data/src/` (not committed: the files ask not to be re-posted) and writes `web/data/` (one list per Bible book, one dictionary per language, `books.json` with a data version).
- `scripts/stamp_sw.py`: run before each release so installed copies update. `scripts/make_icons.py`: draws the icons.
- `web/js/`: `data.js` (loading, counting, choosing cards), `srs.js` (scheduling), `store.js` (all saving, plus two small change hooks), `sync.js` (optional Google sign-in and cloud sync), `morph.js` (grammar codes to English), `app.js` (screens), `support.js` (heart and callout).
- Service worker caches the app and, separately, each Bible book once used (about 23 MB for everything raw, about 6 MB compressed). Cache names start with `bible-vocab-` because other apps share the origin.
- Local use: `python -m http.server 8765` inside `web/`, then open http://localhost:8765/ (add `?nosw` to skip the service worker).

## Decks
The home screen lists the user's decks. A deck saves: language, book and chapters, two frequency limits (times used in the whole testament, and times used inside the chosen passage; each with at-least and at-most, so "used 100+ times in the OT and 10+ times in Genesis 1–11" is one deck), names on/off, quiz type, order and new words per session. Tick several decks and study them together (due cards are merged, a word in two decks appears once). Decks live in `bv:decks` (device only) and are in the backup file. Code: `web/js/decks.js`, `buildSelection` in `web/js/data.js`.

## Motivation features
Points (10 for a card you knew, 2 for trying, +20 for finishing a session of 5+), levels (level n starts at 50·n·(n−1) points), a daily goal (5/10/20/50 cards, default 10), a day streak with rest days (one free to start, one more earned per 7-day streak, up to 2), a week chart and 14 badges. Code: `web/js/game.js`; saved in `bv:game` and included in the backup file. Nothing is sent to analytics except event names (level_up, badge_earned, goal_set).

## Sync (optional)
Progress screen, "Sync between devices": sign in with Google and cards, points, streak, daily goal, decks and ticked decks follow the user between devices. Signed out, none of this runs and the Firebase code is never loaded.
- Cloud: Firebase project `bible-vocab-b436b` (free Spark plan), Authentication (Google only) and Firestore. Data lives at `users/<uid>/cards/<card id>` (one small record per card) and `users/<uid>/meta/state` (points/streak, decks, ticked decks, erase marker). Security rules let a person read and write only their own `users/<uid>` tree.
- Merging: each card by "latest change wins"; points and streaks keep the larger counts and every badge; deck list and ticked decks take whichever side changed last, or a union if both did (so a deck deleted on one device can come back if the other device had changed decks at the same time). "Erase all my progress" also erases the cloud copy, and other devices follow the next time they sync. Everything from the cloud is cleaned field by field before use.
- Triggers: sign-in, start-up when signed in, a few seconds after any change, coming back online, returning to the app after a minute.
- Needs: `taylordrummond.org` and `localhost` in the Firebase authorized domains (done). Sign-in uses a pop-up (the page needs pop-ups allowed); some phone home-screen apps (notably iPhone) may not support that.
- "Delete my synced data" asks for one more Google sign-in, removes the synced records and the sign-in record, and signs out. Progress on the device stays.
- Code: `web/js/sync.js`. The Firebase web config in it identifies the project and is not a secret; the rules are what protect the data.

## Card ids (the key for sync)
A card's id is `<language>:<Strong's number>:<Hebrew consonants or Greek lemma>`, plus `|<form>` for passage-form cards (for example `heb:H0559:אמר`). Sense letters are merged so one dictionary word is one card. Changing the id scheme later would lose saved progress, so keep it.

## Known limits
- Hebrew glosses of rarer words are matched by program and may occasionally be wrong or oddly worded; the commonest ~80 are hand-checked. Greek glosses are from the Abbott-Smith based lexicon.
- Dictionary-form cards show an example verse from the passage (or the first use in the whole testament); there is no transliteration.
- One book, or the whole testament, per session; no multi-book passages yet.
- A few related forms are separate dictionary words (for example Greek "I/me" μέ and ἐγώ, or εἶπον and λέγω), as the source lexicon lists them. Four Hebrew words marked as variant readings (type V, e.g. Psalm 44:14) are left out.
- LXX and textbook word lists are not built.
- Open-graph/preview image URLs assume the app will live at https://taylordrummond.org/bible-vocab/; change them in `web/index.html` if the repo name differs.

## Open questions for the pastor
- Name of the app for the home-screen icon (working title: "Bible Vocab").
- Whether to add the textbook word lists later.
- Repo name / address (assumed `bible-vocab`).
