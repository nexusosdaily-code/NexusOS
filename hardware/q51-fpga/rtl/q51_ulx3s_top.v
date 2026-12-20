// SPDX-License-Identifier: AGPL-3.0-or-later
// Radiona ULX3S (Lattice ECP5) Physical Board Top-Level (`q51_ulx3s_top`)
// Streams 11-byte binary command/response frames over USB-UART (115,200 8N1)
// directly into `q51_fpga_core` for physical on-silicon golden-vector validation.
//
// Command Frame (Host -> FPGA, 11 bytes):
//   [0]    = 0xA5 (sync)
//   [1]    = opcode:
//              0x01 = PING / VERSION + 32-bit cycle counter
//              0x02 = SQUEEZED ENCODE (flags={r[1:0], 2'b00, lane[3:0]}, data64[46:0]=payload)
//              0x03 = SQUEEZED DECODE (flags={r[1:0], 6'b0}, data64=IEEE-754 binary64)
//              0x04 = TWO-MODE LOAD A (data64[50:0]=a51)
//              0x05 = TWO-MODE MIX B -> returns u51 (and latches v51)
//              0x06 = TWO-MODE READ V -> returns latched v51
//   [2]    = flags
//   [3..10]= data64 (big-endian)
//
// Response Frame (FPGA -> Host, 11 bytes):
//   [0]    = 0x5A (sync)
//   [1]    = echoed opcode
//   [2]    = status: {corr_count[1:0], 1'b0, err_flag, out_lane[3:0]}
//   [3..10]= result64 (big-endian)

module q51_ulx3s_top #(
    parameter CLKS_PER_BIT = 217, // 25 MHz / 115,200 baud
    parameter BCH_ROM_FILE = "hardware/q51-fpga/rom/bch47_syndrome_rom.hex"
) (
    input  wire       clk_25mhz,
    input  wire       ftdi_txd,   // Host TX -> FPGA RX
    output wire       ftdi_rxd,   // FPGA TX -> Host RX
    output wire [7:0] led,
    output wire       wifi_gpio0  // Hold high on ULX3S so ESP32 does not reboot FPGA
);
    assign wifi_gpio0 = 1'b1;

    // Power-on synchronous reset generator (16 cycles)
    reg [3:0] por_cnt = 4'd0;
    wire rst_n = (por_cnt == 4'hF);
    always @(posedge clk_25mhz) begin
        if (!rst_n)
            por_cnt <= por_cnt + 4'd1;
    end

    // UART RX / TX
    wire [7:0] rx_byte;
    wire       rx_valid;
    reg  [7:0] tx_byte;
    reg        tx_start;
    wire       tx_busy;

    q51_uart_rx #(.CLKS_PER_BIT(CLKS_PER_BIT)) u_rx (
        .clk      (clk_25mhz),
        .rst_n    (rst_n),
        .rx_pin   (ftdi_txd),
        .rx_byte  (rx_byte),
        .rx_valid (rx_valid)
    );

    q51_uart_tx #(.CLKS_PER_BIT(CLKS_PER_BIT)) u_tx (
        .clk      (clk_25mhz),
        .rst_n    (rst_n),
        .tx_byte  (tx_byte),
        .tx_start (tx_start),
        .tx_pin   (ftdi_rxd),
        .tx_busy  (tx_busy)
    );

    // Core registers
    reg  [1:0]  core_r;
    reg  [3:0]  core_enc_lane;
    reg  [46:0] core_enc_payload;
    wire [63:0] core_enc_ieee64;
    wire        core_enc_err;

    reg  [63:0] core_dec_ieee64;
    wire [3:0]  core_dec_lane;
    wire [46:0] core_dec_payload;
    wire [1:0]  core_dec_corr;
    wire        core_dec_err;

    reg  [50:0] core_tm_a;
    reg  [50:0] core_tm_b;
    wire [50:0] core_tm_u;
    wire [50:0] core_tm_v;
    wire [31:0] core_cycles;

    q51_fpga_core #(.BCH_ROM_FILE(BCH_ROM_FILE)) u_core (
        .clk            (clk_25mhz),
        .rst_n          (rst_n),
        .r_level        (core_r),
        .enc_lane       (core_enc_lane),
        .enc_payload    (core_enc_payload),
        .enc_ieee64     (core_enc_ieee64),
        .enc_err        (core_enc_err),
        .dec_ieee64     (core_dec_ieee64),
        .dec_lane       (core_dec_lane),
        .dec_payload    (core_dec_payload),
        .dec_corr_count (core_dec_corr),
        .dec_err        (core_dec_err),
        .raw_enc_bin    (7'd0),
        .raw_enc_gap    (44'd0),
        .raw_enc_ieee64 (),
        .tm_a           (core_tm_a),
        .tm_b           (core_tm_b),
        .tm_u           (core_tm_u),
        .tm_v           (core_tm_v),
        .tm_rt_a        (),
        .tm_rt_b        (),
        .cycle_count    (core_cycles)
    );

    // Command/Response FSM
    localparam [2:0] ST_RX        = 3'd0;
    localparam [2:0] ST_EXEC1     = 3'd1;
    localparam [2:0] ST_EXEC_WAIT = 3'd2;
    localparam [2:0] ST_EXEC2     = 3'd3;
    localparam [2:0] ST_TX_LD     = 3'd4;
    localparam [2:0] ST_TX_WT     = 3'd5;

    reg [2:0]  fsm;
    reg [3:0]  byte_idx;
    reg [7:0]  cmd_op;
    reg [7:0]  cmd_flags;
    reg [63:0] cmd_data;

    reg [7:0]  resp_status;
    reg [63:0] resp_data;
    reg [50:0] latched_tm_v;

    // LED status diagnostics
    reg        last_err;
    reg [1:0]  last_corr;
    reg        rx_toggle;
    reg        tx_toggle;

    assign led = {last_corr, core_r, last_err, tx_toggle, rx_toggle, core_cycles[23]};

    always @(posedge clk_25mhz or negedge rst_n) begin
        if (!rst_n) begin
            fsm              <= ST_RX;
            byte_idx         <= 4'd0;
            cmd_op           <= 8'd0;
            cmd_flags        <= 8'd0;
            cmd_data         <= 64'd0;
            resp_status      <= 8'd0;
            resp_data        <= 64'd0;
            latched_tm_v     <= 51'd0;
            core_r           <= 2'd0;
            core_enc_lane    <= 4'd0;
            core_enc_payload <= 47'd0;
            core_dec_ieee64  <= 64'd0;
            core_tm_a        <= 51'd0;
            core_tm_b        <= 51'd0;
            tx_byte          <= 8'd0;
            tx_start         <= 1'b0;
            last_err         <= 1'b0;
            last_corr        <= 2'd0;
            rx_toggle        <= 1'b0;
            tx_toggle        <= 1'b0;
        end else begin
            tx_start <= 1'b0;
            case (fsm)
                ST_RX: begin
                    if (rx_valid) begin
                        rx_toggle <= ~rx_toggle;
                        case (byte_idx)
                            4'd0: begin
                                if (rx_byte == 8'hA5)
                                    byte_idx <= 4'd1;
                            end
                            4'd1: begin cmd_op    <= rx_byte; byte_idx <= 4'd2; end
                            4'd2: begin cmd_flags <= rx_byte; byte_idx <= 4'd3; end
                            4'd3: begin cmd_data[63:56] <= rx_byte; byte_idx <= 4'd4; end
                            4'd4: begin cmd_data[55:48] <= rx_byte; byte_idx <= 4'd5; end
                            4'd5: begin cmd_data[47:40] <= rx_byte; byte_idx <= 4'd6; end
                            4'd6: begin cmd_data[39:32] <= rx_byte; byte_idx <= 4'd7; end
                            4'd7: begin cmd_data[31:24] <= rx_byte; byte_idx <= 4'd8; end
                            4'd8: begin cmd_data[23:16] <= rx_byte; byte_idx <= 4'd9; end
                            4'd9: begin cmd_data[15:8]  <= rx_byte; byte_idx <= 4'd10; end
                            4'd10: begin
                                cmd_data[7:0] <= rx_byte;
                                byte_idx      <= 4'd0;
                                fsm           <= ST_EXEC1;
                            end
                            default: byte_idx <= 4'd0;
                        endcase
                    end
                end

                ST_EXEC1: begin
                    // Drive core inputs (u_core samples them on next posedge during ST_EXEC_WAIT)
                    core_r           <= cmd_flags[7:6];
                    core_enc_lane    <= cmd_flags[3:0];
                    core_enc_payload <= cmd_data[46:0];
                    core_dec_ieee64  <= cmd_data;
                    if (cmd_op == 8'h04)
                        core_tm_a <= cmd_data[50:0];
                    if (cmd_op == 8'h05)
                        core_tm_b <= cmd_data[50:0];
                    fsm <= ST_EXEC_WAIT;
                end

                ST_EXEC_WAIT: begin
                    // Wait 1 clock cycle for u_core's registered encode & synchronous BCH BRAM decode
                    fsm <= ST_EXEC2;
                end

                ST_EXEC2: begin
                    // Capture core results (1 cycle after ST_EXEC1 — BCH BRAM & enc_ieee64 ready!)
                    case (cmd_op)
                        8'h01: begin // PING
                            resp_status <= 8'h00;
                            resp_data   <= {32'h5135_3131, core_cycles};
                            last_err    <= 1'b0;
                            last_corr   <= 2'd0;
                        end
                        8'h02: begin // SQUEEZED ENCODE
                            resp_status <= {3'd0, core_enc_err, core_enc_lane};
                            resp_data   <= core_enc_ieee64;
                            last_err    <= core_enc_err;
                            last_corr   <= 2'd0;
                        end
                        8'h03: begin // SQUEEZED DECODE
                            resp_status <= {core_dec_corr, 1'b0, core_dec_err, core_dec_lane};
                            resp_data   <= {17'd0, core_dec_payload};
                            last_err    <= core_dec_err;
                            last_corr   <= core_dec_corr;
                        end
                        8'h04: begin // TWO-MODE LOAD A
                            resp_status <= 8'h00;
                            resp_data   <= {13'd0, core_tm_a};
                            last_err    <= 1'b0;
                            last_corr   <= 2'd0;
                        end
                        8'h05: begin // TWO-MODE MIX -> u51 (latch v51)
                            resp_status  <= 8'h00;
                            resp_data    <= {13'd0, core_tm_u};
                            latched_tm_v <= core_tm_v;
                            last_err     <= 1'b0;
                            last_corr    <= 2'd0;
                        end
                        8'h06: begin // TWO-MODE READ V
                            resp_status <= 8'h00;
                            resp_data   <= {13'd0, latched_tm_v};
                            last_err    <= 1'b0;
                            last_corr   <= 2'd0;
                        end
                        default: begin // Unknown opcode -> fail closed!
                            resp_status <= 8'h10; // err_flag = 1
                            resp_data   <= 64'd0;
                            last_err    <= 1'b1;
                            last_corr   <= 2'd0;
                        end
                    endcase
                    byte_idx <= 4'd0;
                    fsm      <= ST_TX_LD;
                end

                ST_TX_LD: begin
                    if (!tx_busy) begin
                        case (byte_idx)
                            4'd0:  tx_byte <= 8'h5A;
                            4'd1:  tx_byte <= cmd_op;
                            4'd2:  tx_byte <= resp_status;
                            4'd3:  tx_byte <= resp_data[63:56];
                            4'd4:  tx_byte <= resp_data[55:48];
                            4'd5:  tx_byte <= resp_data[47:40];
                            4'd6:  tx_byte <= resp_data[39:32];
                            4'd7:  tx_byte <= resp_data[31:24];
                            4'd8:  tx_byte <= resp_data[23:16];
                            4'd9:  tx_byte <= resp_data[15:8];
                            4'd10: tx_byte <= resp_data[7:0];
                            default: tx_byte <= 8'd0;
                        endcase
                        tx_start  <= 1'b1;
                        tx_toggle <= ~tx_toggle;
                        fsm       <= ST_TX_WT;
                    end
                end

                ST_TX_WT: begin
                    if (tx_busy) begin
                        // Wait until transmission starts & finishes on next ST_TX_LD check
                    end else if (!tx_start) begin
                        if (byte_idx == 4'd10) begin
                            byte_idx <= 4'd0;
                            fsm      <= ST_RX;
                        end else begin
                            byte_idx <= byte_idx + 4'd1;
                            fsm      <= ST_TX_LD;
                        end
                    end
                end

                default: fsm <= ST_RX;
            endcase
        end
    end
endmodule
