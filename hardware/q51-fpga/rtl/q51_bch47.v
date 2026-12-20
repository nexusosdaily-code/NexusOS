// SPDX-License-Identifier: AGPL-3.0-or-later
// Core 2b: Systematic BCH(47, 35, t = 2) DEC Codec (WLS_Q51_SQUEEZING/1, r = 2)
// Generator polynomial g(x) = x^12 + x^10 + x^8 + x^5 + x^4 + x^3 + 1 (13'h1539).
// Uses a 4,096 x 16-bit synchronous syndrome ROM (fits in 1 Lattice ECP5 DP16KD BRAM).
// Repairs 0, 1, or 2 bit flips; fails closed on all 2,967 uncorrectable syndromes (16'hFFFF).

module q51_bch47 #(
    parameter ROM_FILE = "hardware/q51-fpga/rom/bch47_syndrome_rom.hex"
) (
    input  wire        clk,

    // Combinational systematic encode: 35-bit payload -> 47-bit codeword
    input  wire [34:0] enc_data35,
    output wire [46:0] enc_cw47,

    // Registered 1-cycle BRAM-backed decode
    input  wire [46:0] dec_cw47,
    output reg  [34:0] dec_data35,
    output reg  [1:0]  dec_corr_count,
    output reg         dec_err
);
    // Exact 12-bit polynomial remainder (x^k mod 13'h1539) function
    // Matches bch47SyndromeParts() in shared/wls-spectral-gap-v2.ts verbatim.
    function [11:0] calc_bch_syndrome;
        input [46:0] cw;
        integer bit_idx;
        reg [12:0] rem;
        reg [11:0] syn;
        begin
            rem = 13'd1;
            syn = 12'd0;
            for (bit_idx = 0; bit_idx < 47; bit_idx = bit_idx + 1) begin
                if (cw[bit_idx])
                    syn = syn ^ rem[11:0];
                rem = {rem[11:0], 1'b0};
                if (rem[12])
                    rem = rem ^ 13'h1539;
            end
            calc_bch_syndrome = syn;
        end
    endfunction

    // ── ENCODE ──────────────────────────────────────────────────────────
    wire [11:0] enc_parity12 = calc_bch_syndrome({enc_data35, 12'd0});
    assign enc_cw47 = {enc_data35, enc_parity12};

    // ── DECODE (SYNCHRONOUS 4096 x 16-BIT BRAM ROM, FAIL-CLOSED) ────────
    wire [11:0] dec_syn = calc_bch_syndrome(dec_cw47);

    reg [15:0] syndrome_rom [0:4095];
    initial begin
        $readmemh(ROM_FILE, syndrome_rom);
    end

    reg [15:0] rom_entry;
    reg [46:0] cw_pipe;
    always @(posedge clk) begin
        rom_entry <= syndrome_rom[dec_syn];
        cw_pipe   <= dec_cw47;
    end

    reg [46:0] fixed_cw;
    always @(*) begin
        if (rom_entry == 16'hFFFF) begin
            dec_err        = 1'b1;
            dec_corr_count = 2'd0;
            dec_data35     = 35'd0;
            fixed_cw       = 47'd0;
        end else begin
            dec_err        = 1'b0;
            dec_corr_count = rom_entry[13:12];
            fixed_cw       = cw_pipe;
            if (rom_entry[13:12] >= 2'd1)
                fixed_cw = fixed_cw ^ (47'd1 << rom_entry[5:0]);
            if (rom_entry[13:12] == 2'd2)
                fixed_cw = fixed_cw ^ (47'd1 << rom_entry[11:6]);
            dec_data35     = fixed_cw[46:12];
        end
    end
endmodule
