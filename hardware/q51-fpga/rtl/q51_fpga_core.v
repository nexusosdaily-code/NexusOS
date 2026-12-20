// SPDX-License-Identifier: AGPL-3.0-or-later
// Top-Level Synthesizable Digital Validation Core (`q51_fpga_core`)
// Integrates:
//   - Core 1: Q51 51-bit IEEE-754 binary64 bijection codec (fail-closed)
//   - Core 2: 4-bit active lane validator + Variable Squeezing Engine (r = 0, 1, 2)
//   - Core 3: Invertible Q51 x Q51 two-mode Boolean mixer (rot = 19)
//   - 32-bit hardware cycle counter for on-silicon latency measurement
// Target: Radiona ULX3S (Lattice ECP5) via 100% open-source Yosys + nextpnr-ecp5.

module q51_fpga_core #(
    parameter BCH_ROM_FILE = "hardware/q51-fpga/rom/bch47_syndrome_rom.hex"
) (
    input  wire        clk,
    input  wire        rst_n,

    // Mode select for unified squeezed pack/unpack:
    //   r_level = 2'd0 -> Coherent (47-bit payload, 0 parity)
    //   r_level = 2'd1 -> Standard Hamming(47,41) (41-bit payload, 1-bit SEC)
    //   r_level = 2'd2 -> Deep Squeezed BCH(47,35,t=2) (35-bit payload, 2-bit DEC)
    //   r_level = 2'd3 -> Invalid (fail-closed)
    input  wire [1:0]  r_level,

    // Squeezed Encode interface
    input  wire [3:0]  enc_lane,
    input  wire [46:0] enc_payload,
    output reg  [63:0] enc_ieee64,
    output reg         enc_err,

    // Squeezed Decode interface (1-cycle pipeline for synchronous BCH BRAM)
    input  wire [63:0] dec_ieee64,
    output reg  [3:0]  dec_lane,
    output reg  [46:0] dec_payload,
    output reg  [1:0]  dec_corr_count,
    output reg         dec_err,

    // Direct Q51 Bijection pass-through (for raw Gate 1 / UART testing)
    input  wire [6:0]  raw_enc_bin,
    input  wire [43:0] raw_enc_gap,
    output wire [63:0] raw_enc_ieee64,

    // Two-Mode Q51 x Q51 Mixer interface
    input  wire [50:0] tm_a,
    input  wire [50:0] tm_b,
    output wire [50:0] tm_u,
    output wire [50:0] tm_v,
    output wire [50:0] tm_rt_a,
    output wire [50:0] tm_rt_b,

    // Free-running 32-bit cycle counter
    output reg  [31:0] cycle_count
);
    // Active Hub lanes: {0, 1, 2, 3, 4, 5, 15} -> bitmask 16'h803F (lanes 6..14 fail-closed!)
    localparam [15:0] ACTIVE_LANE_MASK = 16'h803F;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)
            cycle_count <= 32'd0;
        else
            cycle_count <= cycle_count + 32'd1;
    end

    // ── CORE 2a & 2b INSTANCES ──────────────────────────────────────────
    wire [46:0] ham_enc_cw;
    wire [40:0] ham_dec_data41;
    wire        ham_dec_corr;
    wire [5:0]  ham_dec_pos;
    wire        ham_dec_err;

    wire [46:0] bch_enc_cw;
    wire [34:0] bch_dec_data35;
    wire [1:0]  bch_dec_corr_cnt;
    wire        bch_dec_err;

    // Raw decode from IEEE-754 binary64 -> (bin, gap) -> (lane4, cw47)
    wire [6:0]  unp_bin;
    wire [43:0] unp_gap;
    wire        unp_err;
    wire [50:0] unp_word51 = {unp_bin, unp_gap};
    wire [3:0]  unp_lane   = unp_word51[50:47];
    wire [46:0] unp_cw47   = unp_word51[46:0];

    // Squeezed encode codeword mux
    reg  [46:0] enc_cw47_mux;
    reg         enc_valid_comb;
    always @(*) begin
        enc_cw47_mux   = 47'd0;
        enc_valid_comb = ACTIVE_LANE_MASK[enc_lane];
        case (r_level)
            2'd0: enc_cw47_mux = enc_payload;
            2'd1: begin
                if (enc_payload[46:41] != 6'd0) enc_valid_comb = 1'b0;
                enc_cw47_mux = ham_enc_cw;
            end
            2'd2: begin
                if (enc_payload[46:35] != 12'd0) enc_valid_comb = 1'b0;
                enc_cw47_mux = bch_enc_cw;
            end
            default: enc_valid_comb = 1'b0;
        endcase
    end

    wire [50:0] enc_word51 = {enc_lane, enc_cw47_mux};
    wire [63:0] sq_enc_ieee64;

    q51_bijection_codec u_bij_sq (
        .enc_bin    (enc_word51[50:44]),
        .enc_gap    (enc_word51[43:0]),
        .enc_ieee64 (sq_enc_ieee64),
        .dec_ieee64 (dec_ieee64),
        .dec_bin    (unp_bin),
        .dec_gap    (unp_gap),
        .dec_err    (unp_err)
    );

    q51_bijection_codec u_bij_raw (
        .enc_bin    (raw_enc_bin),
        .enc_gap    (raw_enc_gap),
        .enc_ieee64 (raw_enc_ieee64),
        .dec_ieee64 (64'd0),
        .dec_bin    (),
        .dec_gap    (),
        .dec_err    ()
    );

    q51_hamming47 u_hamming (
        .enc_data41    (enc_payload[40:0]),
        .enc_cw47      (ham_enc_cw),
        .dec_cw47      (unp_cw47),
        .dec_data41    (ham_dec_data41),
        .dec_corrected (ham_dec_corr),
        .dec_corr_pos  (ham_dec_pos),
        .dec_err       (ham_dec_err)
    );

    q51_bch47 #(.ROM_FILE(BCH_ROM_FILE)) u_bch (
        .clk            (clk),
        .enc_data35     (enc_payload[34:0]),
        .enc_cw47       (bch_enc_cw),
        .dec_cw47       (unp_cw47),
        .dec_data35     (bch_dec_data35),
        .dec_corr_count (bch_dec_corr_cnt),
        .dec_err        (bch_dec_err)
    );

    // ── REGISTERED ENCODE OUTPUT ────────────────────────────────────────
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            enc_ieee64 <= 64'd0;
            enc_err    <= 1'b0;
        end else if (enc_valid_comb) begin
            enc_ieee64 <= sq_enc_ieee64;
            enc_err    <= 1'b0;
        end else begin
            enc_ieee64 <= 64'd0;
            enc_err    <= 1'b1;
        end
    end

    // ── PIPELINED DECODE (ALIGNS r=0/1 WITH 1-CYCLE BCH BRAM) ───────────
    reg [1:0]  r_pipe;
    reg [3:0]  lane_pipe;
    reg        unp_err_pipe;
    reg [46:0] r0_payload_pipe;
    reg [40:0] ham_data_pipe;
    reg        ham_corr_pipe;
    reg        ham_err_pipe;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            r_pipe          <= 2'd0;
            lane_pipe       <= 4'd0;
            unp_err_pipe    <= 1'b1;
            r0_payload_pipe <= 47'd0;
            ham_data_pipe   <= 41'd0;
            ham_corr_pipe   <= 1'b0;
            ham_err_pipe    <= 1'b0;
        end else begin
            r_pipe          <= r_level;
            lane_pipe       <= unp_lane;
            unp_err_pipe    <= unp_err || !ACTIVE_LANE_MASK[unp_lane];
            r0_payload_pipe <= unp_cw47;
            ham_data_pipe   <= ham_dec_data41;
            ham_corr_pipe   <= ham_dec_corr;
            ham_err_pipe    <= ham_dec_err;
        end
    end

    always @(*) begin
        dec_lane       = 4'd0;
        dec_payload    = 47'd0;
        dec_corr_count = 2'd0;
        dec_err        = 1'b1;
        if (!unp_err_pipe) begin
            case (r_pipe)
                2'd0: begin
                    dec_err        = 1'b0;
                    dec_lane       = lane_pipe;
                    dec_payload    = r0_payload_pipe;
                    dec_corr_count = 2'd0;
                end
                2'd1: begin
                    if (!ham_err_pipe) begin
                        dec_err        = 1'b0;
                        dec_lane       = lane_pipe;
                        dec_payload    = {6'd0, ham_data_pipe};
                        dec_corr_count = {1'b0, ham_corr_pipe};
                    end
                end
                2'd2: begin
                    if (!bch_dec_err) begin
                        dec_err        = 1'b0;
                        dec_lane       = lane_pipe;
                        dec_payload    = {12'd0, bch_dec_data35};
                        dec_corr_count = bch_dec_corr_cnt;
                    end
                end
                default: dec_err = 1'b1;
            endcase
        end
    end

    // ── CORE 3: TWO-MODE BOOLEAN MIXER ──────────────────────────────────
    q51_two_mode_mixer u_two_mode (
        .mix_a   (tm_a),
        .mix_b   (tm_b),
        .mix_u   (tm_u),
        .mix_v   (tm_v),
        .unmix_u (tm_u),
        .unmix_v (tm_v),
        .unmix_a (tm_rt_a),
        .unmix_b (tm_rt_b)
    );
endmodule
