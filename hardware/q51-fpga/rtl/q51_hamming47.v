// SPDX-License-Identifier: AGPL-3.0-or-later
// Core 2a: Hamming(47, 41) SEC Codec (WLS_SPECTRAL_GAP/2, squeezing profile r = 1)
// Parity bits at 1-based positions 1, 2, 4, 8, 16, 32 (0-based bits 0, 1, 3, 7, 15, 31).
// Fails closed on any syndrome > 47 (uncorrectable multi-bit error).

module q51_hamming47 (
    input  wire [40:0] enc_data41,
    output wire [46:0] enc_cw47,

    input  wire [46:0] dec_cw47,
    output reg  [40:0] dec_data41,
    output reg         dec_corrected,
    output reg  [5:0]  dec_corr_pos,
    output reg         dec_err
);
    // Parity masks matching PARITY_MASK_LO / PARITY_MASK_HI in shared/wls-spectral-gap-v2.ts
    localparam [46:0] MASK_P0 = 47'h5555_5555_5555; // pos & 1
    localparam [46:0] MASK_P1 = 47'h6666_6666_6666; // pos & 2
    localparam [46:0] MASK_P2 = 47'h7878_7878_7878; // pos & 4
    localparam [46:0] MASK_P3 = 47'h7F80_7F80_7F80; // pos & 8
    localparam [46:0] MASK_P4 = 47'h0000_7FFF_8000; // pos & 16 (1-based 16..31 -> bits 15..30)
    localparam [46:0] MASK_P5 = 47'h7FFF_8000_0000; // pos & 32

    // ── ENCODE ──────────────────────────────────────────────────────────
    // Place 41 data bits into non-power-of-two positions (0-based):
    // bit 2       <- d[0]
    // bits 4..6   <- d[3:1]
    // bits 8..14  <- d[10:4]
    // bits 16..30 <- d[25:11]
    // bits 32..46 <- d[40:26]
    wire [46:0] raw_cw = {
        enc_data41[40:26], // [46:32]
        1'b0,              // [31] p5
        enc_data41[25:11], // [30:16]
        1'b0,              // [15] p4
        enc_data41[10:4],  // [14:8]
        1'b0,              // [7]  p3
        enc_data41[3:1],   // [6:4]
        1'b0,              // [3]  p2
        enc_data41[0],     // [2]
        1'b0,              // [1]  p1
        1'b0               // [0]  p0
    };

    wire ep0 = ^(raw_cw & MASK_P0);
    wire ep1 = ^(raw_cw & MASK_P1);
    wire ep2 = ^(raw_cw & MASK_P2);
    wire ep3 = ^(raw_cw & MASK_P3);
    wire ep4 = ^(raw_cw & MASK_P4);
    wire ep5 = ^(raw_cw & MASK_P5);

    assign enc_cw47 = raw_cw
                    | ({46'd0, ep0})
                    | ({45'd0, ep1, 1'd0})
                    | ({43'd0, ep2, 3'd0})
                    | ({39'd0, ep3, 7'd0})
                    | ({31'd0, ep4, 15'd0})
                    | ({15'd0, ep5, 31'd0});

    // ── DECODE (FAIL-CLOSED) ────────────────────────────────────────────
    wire [5:0] syn = {
        ^(dec_cw47 & MASK_P5),
        ^(dec_cw47 & MASK_P4),
        ^(dec_cw47 & MASK_P3),
        ^(dec_cw47 & MASK_P2),
        ^(dec_cw47 & MASK_P1),
        ^(dec_cw47 & MASK_P0)
    };

    reg [46:0] fixed_cw;
    always @(*) begin
        if (syn > 6'd47) begin
            dec_err       = 1'b1;
            dec_corrected = 1'b0;
            dec_corr_pos  = 6'd0;
            dec_data41    = 41'd0;
            fixed_cw      = 47'd0;
        end else begin
            dec_err       = 1'b0;
            dec_corrected = (syn != 6'd0);
            dec_corr_pos  = syn;
            fixed_cw      = (syn != 6'd0) ? (dec_cw47 ^ (47'd1 << (syn - 6'd1))) : dec_cw47;
            dec_data41    = {
                fixed_cw[46:32],
                fixed_cw[30:16],
                fixed_cw[14:8],
                fixed_cw[6:4],
                fixed_cw[2]
            };
        end
    end
endmodule
