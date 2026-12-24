# Browser WLS Learning Lab

The first development version is available at `/learning-lab`, with labelled
links from Spectral IDE and the WavelengthScript Translator.

## Use

1. Start with the supplied synthetic examples, or edit the training and
   held-out evaluation JSON. Decimal coordinates are strings; labels are
   numeric `0` or `1`.
2. Choose 1–3 epochs and a learning rate from `0.001` to `1.000`.
3. Optionally enable fitted scaling. The scales come only from training data;
   evaluation outside those fitted magnitudes fails rather than refitting.
4. Select **Train and evaluate**. Inspect weights, bias, errors, predictions,
   intermediate parameter assignments and each invocation's cycle count.
5. Inspect a generated WLS stage in the editor. **Run source separately**
   executes that source through the retained bounded VM; it does not turn
   arbitrary edits into a newly trained model.

The adapter retains the existing two-feature fractional learner, configurable
rate and fitted scaling APIs. It does not replace their mathematical contracts
or increase their budgets. Limits remain four training samples, 16 evaluation
samples and 2,048 cycles per individual invocation. Scaling and learning are
separate bounded invocations, not one execution with an expanded limit.

## Ownership and privacy

Training and source execution use disposable module workers. Completion,
failure, cancellation and the ten-second host deadline terminate the worker.
Changing inputs or source invalidates dependent displayed results and rejects
obsolete completion callbacks. Unmount cancels owned jobs.

There is no dataset upload endpoint, storage, model persistence, payment,
automatic sharing or external AI provider in this feature. Page delivery and
the site's existing general shell are still network-dependent. This is not
an independently distributed/offline client or proof of secrecy against an
operator controlling delivered application code. Use synthetic examples only.

## Verification

- New adapter, worker-lifecycle and page checks: **26 passed**.
- Related IDE and Translator regression checks: **15 passed** in the same
  development verification sequence.
- TypeScript and production frontend bundling passed, including configured
  entry/vendor bundle-size gates. The full server release suite was not run.
- Native Chromium exercised actual worker training, fitted scaling,
  out-of-range rejection, recovery and edited-source execution.
- That native run observed six workers closing before browser-context teardown,
  zero new mutation requests during Lab interactions and zero page exceptions.
- The native 390-pixel viewport check found no page-wide horizontal overflow.
- Previous numerical engine evidence is separate from this new interface.
  Physical mobile devices and a combined call/file/Lab workspace were not
  freshly tested, nor was the new interface run in Firefox or WebKit.

Repeat the focused page/adapter checks with the project's Vitest client project.
Run the native check against a running development application:

```sh
LEARNING_LAB_BASE_URL="https://$REPLIT_DEV_DOMAIN" \
  node_modules/.bin/node scripts/test-browser-learning-lab.mjs
```

The browser check blocks mutating service requests. It never signs in or
creates real contracts, payments or participant records.
