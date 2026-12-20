// SPDX-License-Identifier: AGPL-3.0-or-later
// Core 3: Invertible Two-Mode Boolean Mixer (WLS_Q51_TWO_MODE_MIX/1)
// Strictly invertible det = 1 over GF(2)^51 with default rotation = 19 (gcd(19, 51) = 1).
// Matches mixTwoModeQ51Word / unmixTwoModeQ51Word in shared/wls-spectral-resilience.ts verbatim.

module q51_two_mode_mixer (
    input  wire [50:0] mix_a,
    input  wire [50:0] mix_b,
    output wire [50:0] mix_u,
    output wire [50:0] mix_v,

    input  wire [50:0] unmix_u,
    input  wire [50:0] unmix_v,
    output wire [50:0] unmix_a,
    output wire [50:0] unmix_b
);
    // Forward Feistel mix: u = a ^ b; v = b ^ rotl51(u, 19)
    wire [50:0] u_int = mix_a ^ mix_b;
    wire [50:0] u_rot = {u_int[31:0], u_int[50:32]}; // rotl51 by 19 (pure wiring!)
    assign mix_u = u_int;
    assign mix_v = mix_b ^ u_rot;

    // Inverse Feistel unmix: b = v ^ rotl51(u, 19); a = u ^ b
    wire [50:0] inv_u_rot = {unmix_u[31:0], unmix_u[50:32]};
    wire [50:0] b_int     = unmix_v ^ inv_u_rot;
    assign unmix_b = b_int;
    assign unmix_a = unmix_u ^ b_int;
endmodule
