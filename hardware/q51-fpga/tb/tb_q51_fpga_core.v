// SPDX-License-Identifier: AGPL-3.0-or-later
// Gate 1: Self-Checking RTL Testbench for q51_fpga_core
// Verifies 100% bit-exact match against all 950 frozen TypeScript golden vectors
// plus reserved-lane (6..14) and invalid squeezing-level (r=3) fail-closed checks.

`timescale 1ns/1ps

module tb_q51_fpga_core;
    reg         clk = 1'b0;
    reg         rst_n = 1'b0;
    reg  [1:0]  r_level = 2'd0;
    reg  [3:0]  enc_lane = 4'd0;
    reg  [46:0] enc_payload = 47'd0;
    wire [63:0] enc_ieee64;
    wire        enc_err;

    reg  [63:0] dec_ieee64 = 64'd0;
    wire [3:0]  dec_lane;
    wire [46:0] dec_payload;
    wire [1:0]  dec_corr_count;
    wire        dec_err;

    reg  [6:0]  raw_enc_bin = 7'd0;
    reg  [43:0] raw_enc_gap = 44'd0;
    wire [63:0] raw_enc_ieee64;

    reg  [50:0] tm_a = 51'd0;
    reg  [50:0] tm_b = 51'd0;
    wire [50:0] tm_u;
    wire [50:0] tm_v;
    wire [50:0] tm_rt_a;
    wire [50:0] tm_rt_b;

    wire [31:0] cycle_count;

    // Also instantiate standalone bijection codec to test raw decode directly
    reg  [63:0] raw_dec_ieee64 = 64'd0;
    wire [6:0]  raw_dec_bin;
    wire [43:0] raw_dec_gap;
    wire        raw_dec_err;

    q51_bijection_codec u_raw_bij (
        .enc_bin    (raw_enc_bin),
        .enc_gap    (raw_enc_gap),
        .enc_ieee64 (),
        .dec_ieee64 (raw_dec_ieee64),
        .dec_bin    (raw_dec_bin),
        .dec_gap    (raw_dec_gap),
        .dec_err    (raw_dec_err)
    );

    q51_fpga_core dut (
        .clk            (clk),
        .rst_n          (rst_n),
        .r_level        (r_level),
        .enc_lane       (enc_lane),
        .enc_payload    (enc_payload),
        .enc_ieee64     (enc_ieee64),
        .enc_err        (enc_err),
        .dec_ieee64     (dec_ieee64),
        .dec_lane       (dec_lane),
        .dec_payload    (dec_payload),
        .dec_corr_count (dec_corr_count),
        .dec_err        (dec_err),
        .raw_enc_bin    (raw_enc_bin),
        .raw_enc_gap    (raw_enc_gap),
        .raw_enc_ieee64 (raw_enc_ieee64),
        .tm_a           (tm_a),
        .tm_b           (tm_b),
        .tm_u           (tm_u),
        .tm_v           (tm_v),
        .tm_rt_a        (tm_rt_a),
        .tm_rt_b        (tm_rt_b),
        .cycle_count    (cycle_count)
    );

    always #5 clk = ~clk; // 100 MHz clock

    integer fd, rc;
    integer total_pass = 0;
    integer total_fail = 0;

    // Temporary scan variables
    reg [7:0]  v_bin;
    reg [43:0] v_gap;
    reg [63:0] v_ieee;
    reg [3:0]  v_r;
    reg [3:0]  v_lane;
    reg [47:0] v_payload;
    reg [47:0] v_rx_cw47;
    reg [3:0]  v_exp_err;
    reg [3:0]  v_exp_corr;
    reg [50:0] v_rx_word51;
    reg [51:0] v_a, v_b, v_u, v_v;
    integer    lane_i;

    initial begin
        rst_n = 1'b0;
        repeat (3) @(posedge clk);
        rst_n = 1'b1;
        @(posedge clk);

        // ── 1. Q51 VALID BIJECTION VECTORS ──────────────────────────────
        fd = $fopen("hardware/q51-fpga/vectors/q51_bijection_valid.txt", "r");
        if (fd == 0) begin
            $display("FATAL: cannot open q51_bijection_valid.txt");
            $finish_and_return(1);
        end
        while (!$feof(fd)) begin
            rc = $fscanf(fd, "%h %h %h\n", v_bin, v_gap, v_ieee);
            if (rc == 3) begin
                raw_enc_bin    = v_bin[6:0];
                raw_enc_gap    = v_gap;
                raw_dec_ieee64 = v_ieee;
                #1;
                if (raw_enc_ieee64 !== v_ieee) begin
                    $display("FAIL [Q51 ENC] bin=%0d gap=%h got=%h exp=%h", v_bin, v_gap, raw_enc_ieee64, v_ieee);
                    total_fail = total_fail + 1;
                end else if (raw_dec_err !== 1'b0 || raw_dec_bin !== v_bin[6:0] || raw_dec_gap !== v_gap) begin
                    $display("FAIL [Q51 DEC] ieee=%h err=%b bin=%0d(exp %0d) gap=%h(exp %h)",
                             v_ieee, raw_dec_err, raw_dec_bin, v_bin, raw_dec_gap, v_gap);
                    total_fail = total_fail + 1;
                end else begin
                    total_pass = total_pass + 1;
                end
            end
        end
        $fclose(fd);

        // ── 2. Q51 FAIL-CLOSED INVALID IEEE-754 VECTORS ─────────────────
        fd = $fopen("hardware/q51-fpga/vectors/q51_bijection_invalid.txt", "r");
        if (fd == 0) begin
            $display("FATAL: cannot open q51_bijection_invalid.txt");
            $finish_and_return(1);
        end
        while (!$feof(fd)) begin
            rc = $fscanf(fd, "%h\n", v_ieee);
            if (rc == 1) begin
                raw_dec_ieee64 = v_ieee;
                #1;
                if (raw_dec_err !== 1'b1 || raw_dec_bin !== 7'd0 || raw_dec_gap !== 44'd0) begin
                    $display("FAIL [Q51 INVALID] ieee=%h did NOT fail closed (err=%b bin=%0d gap=%h)",
                             v_ieee, raw_dec_err, raw_dec_bin, raw_dec_gap);
                    total_fail = total_fail + 1;
                end else begin
                    total_pass = total_pass + 1;
                end
            end
        end
        $fclose(fd);

        // ── 3. SQUEEZING PROFILES (r = 0, 1, 2) + FAULT INJECTION ───────
        fd = $fopen("hardware/q51-fpga/vectors/q51_squeezing_vectors.txt", "r");
        if (fd == 0) begin
            $display("FATAL: cannot open q51_squeezing_vectors.txt");
            $finish_and_return(1);
        end
        while (!$feof(fd)) begin
            rc = $fscanf(fd, "%h %h %h %h %h %h %h\n",
                         v_r, v_lane, v_payload, v_ieee, v_rx_cw47, v_exp_err, v_exp_corr);
            if (rc == 7) begin
                // Encode check
                r_level     = v_r[1:0];
                enc_lane    = v_lane;
                enc_payload = v_payload[46:0];

                // Build received IEEE-754 wavelength from (lane, rx_cw47) using raw encoder
                v_rx_word51 = {v_lane, v_rx_cw47[46:0]};
                raw_enc_bin = v_rx_word51[50:44];
                raw_enc_gap = v_rx_word51[43:0];
                #1;
                dec_ieee64  = raw_enc_ieee64;

                @(posedge clk);
                #1; // Wait for registered encode + 1-cycle pipelined BCH BRAM decode

                if (enc_err !== 1'b0 || enc_ieee64 !== v_ieee) begin
                    $display("FAIL [SQ ENC] r=%0d lane=%0d payload=%h got=%h(err=%b) exp=%h",
                             v_r, v_lane, v_payload, enc_ieee64, enc_err, v_ieee);
                    total_fail = total_fail + 1;
                end else if (v_exp_err[0] == 1'b1) begin
                    if (dec_err !== 1'b1 || dec_payload !== 47'd0) begin
                        $display("FAIL [SQ FAIL-CLOSED] r=%0d lane=%0d cw=%h did NOT fail closed (err=%b payload=%h)",
                                 v_r, v_lane, v_rx_cw47, dec_err, dec_payload);
                        total_fail = total_fail + 1;
                    end else begin
                        total_pass = total_pass + 1;
                    end
                end else begin
                    if (dec_err !== 1'b0 || dec_lane !== v_lane || dec_payload !== v_payload[46:0] || dec_corr_count !== v_exp_corr[1:0]) begin
                        $display("FAIL [SQ DEC] r=%0d lane=%0d got(err=%b lane=%0d pay=%h corr=%0d) exp(lane=%0d pay=%h corr=%0d)",
                                 v_r, v_lane, dec_err, dec_lane, dec_payload, dec_corr_count,
                                 v_lane, v_payload[46:0], v_exp_corr[1:0]);
                        total_fail = total_fail + 1;
                    end else begin
                        total_pass = total_pass + 1;
                    end
                end
            end
        end
        $fclose(fd);

        // ── 4. RESERVED LANES (6..14) & INVALID r=3 FAIL-CLOSED ─────────
        for (lane_i = 6; lane_i <= 14; lane_i = lane_i + 1) begin
            r_level     = 2'd1;
            enc_lane    = lane_i[3:0];
            enc_payload = 47'd42;
            v_rx_word51 = {lane_i[3:0], 47'd0};
            raw_enc_bin = v_rx_word51[50:44];
            raw_enc_gap = v_rx_word51[43:0];
            #1;
            dec_ieee64  = raw_enc_ieee64;
            @(posedge clk);
            #1;
            if (enc_err !== 1'b1 || dec_err !== 1'b1) begin
                $display("FAIL [RESERVED LANE] lane=%0d enc_err=%b dec_err=%b", lane_i, enc_err, dec_err);
                total_fail = total_fail + 1;
            end else begin
                total_pass = total_pass + 1;
            end
        end

        // Invalid squeezing level r = 3 must fail closed on both encode and decode
        r_level     = 2'd3;
        enc_lane    = 4'd1;
        enc_payload = 47'd1;
        @(posedge clk);
        #1;
        if (enc_err !== 1'b1 || dec_err !== 1'b1) begin
            $display("FAIL [INVALID R=3] enc_err=%b dec_err=%b", enc_err, dec_err);
            total_fail = total_fail + 1;
        end else begin
            total_pass = total_pass + 1;
        end

        // ── 5. TWO-MODE Q51 x Q51 BOOLEAN MIXER VECTORS ─────────────────
        fd = $fopen("hardware/q51-fpga/vectors/q51_two_mode_vectors.txt", "r");
        if (fd == 0) begin
            $display("FATAL: cannot open q51_two_mode_vectors.txt");
            $finish_and_return(1);
        end
        while (!$feof(fd)) begin
            rc = $fscanf(fd, "%h %h %h %h\n", v_a, v_b, v_u, v_v);
            if (rc == 4) begin
                tm_a = v_a[50:0];
                tm_b = v_b[50:0];
                #1;
                if (tm_u !== v_u[50:0] || tm_v !== v_v[50:0] || tm_rt_a !== v_a[50:0] || tm_rt_b !== v_b[50:0]) begin
                    $display("FAIL [TWO-MODE] a=%h b=%h got(u=%h v=%h rt=%h,%h) exp(u=%h v=%h)",
                             v_a, v_b, tm_u, tm_v, tm_rt_a, tm_rt_b, v_u, v_v);
                    total_fail = total_fail + 1;
                end else begin
                    total_pass = total_pass + 1;
                end
            end
        end
        $fclose(fd);

        $display("============================================================");
        $display("GATE 1 RTL SIMULATION SUMMARY: PASS=%0d  FAIL=%0d  CYCLES=%0d", total_pass, total_fail, cycle_count);
        $display("============================================================");
        if (total_fail != 0)
            $finish_and_return(1);
        $finish;
    end
endmodule
