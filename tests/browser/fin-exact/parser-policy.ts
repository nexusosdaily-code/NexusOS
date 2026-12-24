import { z } from "zod";

// Configure the real parser BEFORE constructing imported schemas. Zod otherwise
// probes Function() (and catches the CSP refusal); even a caught probe emits a
// violation. This selects its supported interpreter, without relaxing CSP,
// replacing a browser API, or changing production/global application settings.
z.config({ jitless: true });
