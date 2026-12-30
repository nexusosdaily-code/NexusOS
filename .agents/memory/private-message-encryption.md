---
name: Private message encryption
description: New private messages must be locked on the device; every server writer refuses readable text
---

The founder asked (29 December 2026) for private messages to be locked on the device so the server stores no readable text. Older messages stay readable and are labelled "Not encrypted"; public broadcasts stay public.

**Why:** privacy is stated policy, and the earlier Hub wording claimed encryption that did not exist.

**How to apply:** any new way of writing a private message must require locked text and must never encode, preview or log the plaintext on the server. Do not claim protection from a dishonest operator: the server still delivers the public keys and the app code.

The shared default query function requests only the first part of a query key, so a screen whose key carries an id needs its own fetch function.
