# Q51 maths and chip-simulation checks re-run, 2026-12-29 (Perth)

    **Test machine** (development workspace, commit 95b21c8e), except the last line. These are tests and simulations on chosen cases, **not a formal proof** and not physical hardware.

    - Golden vectors regenerated from the live TypeScript reference: no difference from the stored files.
    - Chip-logic simulation (Icarus Verilog 12.0): 960 passed, 0 failed.
    - Serial-link simulation: 5 passed, 0 failed.
    - Synthesis (Yosys 0.51): 0 problems reported; core 1,367 LUT4, full board top 1,660 LUT4.
    - Spectral software tests: 11 files, 135 passed, 0 failed.
    - Bijection vector check against the clean-room verifier: matched.
    - Warnings: the simulator reported modules without a timescale.

    **Live website:** home page answered 200, health check 200, the removed /founders page 404.
    