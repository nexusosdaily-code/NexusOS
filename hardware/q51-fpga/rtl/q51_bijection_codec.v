// SPDX-License-Identifier: AGPL-3.0-or-later
// Core 1: Q51 51-bit IEEE-754 binary64 Bijection Codec (WLS_SPECTRAL_GAP/1)
// Pure fixed-point/mantissa bit logic — zero floating-point DSP slices.
// Matches shared/wls-spectral-gap.ts bit-for-bit, including fail-closed rejection.

module q51_bijection_codec (
    // Encode: 7-bit CE bin (0..127) + 44-bit gap -> exact IEEE-754 binary64
    input  wire [6:0]  enc_bin,
    input  wire [43:0] enc_gap,
    output wire [63:0] enc_ieee64,

    // Decode: IEEE-754 binary64 -> 7-bit CE bin + 44-bit gap, fail-closed on invalid
    input  wire [63:0] dec_ieee64,
    output reg  [6:0]  dec_bin,
    output reg  [43:0] dec_gap,
    output reg         dec_err
);
    // ── ENCODE ──────────────────────────────────────────────────────────
    // CE_TABLE[bin] = 380 + bin * 3.125 = (3040 + 25 * bin) / 8 nm.
    // 25 * bin = (bin << 4) + (bin << 3) + bin (shift-add, zero DSPs).
    wire [12:0] enc_bin_x25 = ({2'd0, enc_bin, 4'd0}) + ({3'd0, enc_bin, 3'd0}) + ({6'd0, enc_bin});
    wire [12:0] enc_base_eighth = 13'd3040 + enc_bin_x25;
    wire [52:0] enc_scaled = {enc_base_eighth, 40'd0} + {9'd0, enc_gap};

    // Split at 512.0 nm (bit 52):
    //   nm < 512.0 -> exp = 1031 (11'h407), mantissa = {scaled[50:0], 1'b0}
    //   nm >= 512.0 -> exp = 1032 (11'h408), mantissa = scaled[51:0]
    wire [10:0] enc_exp  = enc_scaled[52] ? 11'h408 : 11'h407;
    wire [51:0] enc_mant = enc_scaled[52] ? enc_scaled[51:0] : {enc_scaled[50:0], 1'b0};
    assign enc_ieee64 = {1'b0, enc_exp, enc_mant};

    // ── DECODE (FAIL-CLOSED) ────────────────────────────────────────────
    wire        dec_sign = dec_ieee64[63];
    wire [10:0] dec_exp  = dec_ieee64[62:52];
    wire [51:0] dec_mant = dec_ieee64[51:0];

    wire exp_is_407 = (dec_exp == 11'h407);
    wire exp_is_408 = (dec_exp == 11'h408);

    // Reconstruct exact scaled value in units of 2^-43 nm
    wire [52:0] dec_scaled = exp_is_407 ? {2'b01, dec_mant[51:1]} : {1'b1, dec_mant};

    // Valid range: [380.0, 780.0) nm -> [3040 << 40, 6240 << 40)
    wire in_nm_range = (dec_scaled >= {13'd3040, 40'd0}) && (dec_scaled < {13'd6240, 40'd0});

    // Exact floor(delta_eighth / 25) for delta_eighth in 0..3199 using shift-add * 1311 >> 15
    // 1311 = 1024 + 256 + 32 - 1 (zero DSP multipliers)
    wire [12:0] delta_eighth = dec_scaled[52:40] - 13'd3040;
    wire [23:0] prod_1311 = ({1'd0, delta_eighth, 10'd0})
                          + ({3'd0, delta_eighth, 8'd0})
                          + ({6'd0, delta_eighth, 5'd0})
                          - ({11'd0, delta_eighth});
    wire [6:0]  cand_bin = prod_1311[21:15];
    wire [12:0] cand_bin_x25 = ({2'd0, cand_bin, 4'd0}) + ({3'd0, cand_bin, 3'd0}) + ({6'd0, cand_bin});
    wire [4:0]  rem_eighth = delta_eighth - cand_bin_x25; // 0..24 eighths of a nm

    // Guard-band fail-closed check: gap44 must be < 2^44 (< 2.0 nm = 16 eighths)
    wire in_guard_band = rem_eighth[4]; // rem_eighth >= 16

    wire dec_valid = (dec_sign == 1'b0)
                  && (exp_is_407 || exp_is_408)
                  && !(exp_is_407 && (dec_mant[0] != 1'b0))
                  && in_nm_range
                  && !in_guard_band;

    always @(*) begin
        if (dec_valid) begin
            dec_err = 1'b0;
            dec_bin = cand_bin;
            dec_gap = {rem_eighth[3:0], dec_scaled[39:0]};
        end else begin
            dec_err = 1'b1;
            dec_bin = 7'd0;
            dec_gap = 44'd0;
        end
    end
endmodule
