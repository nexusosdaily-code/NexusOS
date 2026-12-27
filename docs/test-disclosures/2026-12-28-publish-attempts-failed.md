# Two publish attempts failed (2026-12-27 UTC / 28 December Perth)

    **Where these results came from: the publishing build machine**, not the live website. Neither attempt was published.

    1. Release tests passed (19,119 passed, 79 skipped, 0 failed). The packaged image was then over the 8 GiB limit. The pre-publish audit had not checked package size. Uploaded recordings and tool caches were then excluded from the published image.
    2. Release tests passed (same counts). The build was then stopped with signal SIGTERM before the image was made. The cause is not verified, so the size change is not yet proven.
    