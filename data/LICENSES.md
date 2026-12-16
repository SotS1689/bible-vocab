# Data licenses

The word lists in `web/data/` are built from these sources (checked 2026-12-15). The source files themselves
are downloaded by `scripts/build_data.py --fetch` and are not stored in this repository.

## STEPBible Data (Tyndale House, Cambridge), CC BY 4.0
https://github.com/STEPBible/STEPBible-Data
Files used: TAHOT (Hebrew OT), TAGNT (Greek NT), TBESG (Greek brief lexicon).
"Data created by www.STEPBible.org based on work at Tyndale House Cambridge (CC BY 4.0)". The licence allows
including any part of the data in software or publications and reformatting it, with attribution to Tyndale House
and STEPBible.org and a link to https://STEPBible.github.io/STEPBible-Data. The file headers also ask that copies of
the files not be posted elsewhere, so only the derived word lists are published here.
Changes made: prefixes/suffixes folded into their word; Qere used; words only in other Greek editions left out;
data split into per-book JSON.
Not used: TBESH (its header says permission is needed from Online Bible); TTESV (CC BY-NC).

## OpenScriptures Hebrew Lexicon, CC BY 4.0
https://github.com/openscriptures/HebrewLexicon (home page: "licensed under a Creative Commons Attribution 4.0
International License"). Built on Brown-Driver-Briggs (public domain) and Strong's Hebrew Dictionary (public domain).
Used for the Hebrew glosses.

## Upstream notes
- Hebrew text: Westminster Leningrad Codex via OpenScriptures (public domain), as corrected by Tyndale House.
- TAGNT grammar is based on James Tauber's MorphGNT (CC BY-SA) and spellings on NA28; STEPBible publishes the tagged
  data under CC BY, and this project relies on that.
