# Unicode encoder round trip on the live website (2026-12-27)

    **Where this result came from: the live website**, `wnsp.io/ce-code-writer`, on an Android phone in Chrome. Reported and screen-recorded by the founder; the recording was reviewed here and is not published.

    - Input: a short te reo Māori passage with blank line breaks and the macron letter ā.
    - The page reported 122 Unicode code points and 123 UTF-8 coordinate frames (ā takes two bytes).
    - "Load encoded payload for decoding" then "Decode coordinates" returned the passage. **Passed**: the decoded text shown matched the input visible in the recording.

    Limits: compared by eye, not byte for byte. One passage in one script on one device. Not a security review.
    