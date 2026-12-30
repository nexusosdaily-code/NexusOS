# Shorter README: test results, 30 December 2026

    Where these results came from: the test machine (project workspace), not the live website. Nothing here affects the live site; no app code changed.

    The proposed documentation files were placed over the workspace copy, tested, then removed. Missing files were fetched from the sync branch for the later runs.

    | Run | Result | Reason for failures |
    |---|---|---|
    | First draft | 125 passed, 3 failed | README lacked the required project description and dated WLS evidence wording |
    | Corrected draft, 9 files | 166 passed, 2 failed | A README link pointed to a folder, and some linked files were not in the workspace |
    | Link fixed, 2 files | 39 passed, 2 failed | One linked disclosure file was still missing from the test copy |
    | Missing file supplied, 3 files | 53 passed, 0 failed | |

    The development record check agreed during the first draft run. The full audit was not run, and no browser tests were run here.

    GitHub checks on commit 8eeddd9a7eedab3eb7e041560bdfa07b351fe321: all five passed.
    