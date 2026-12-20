// SPDX-License-Identifier: AGPL-3.0-or-later
// Gate 3 Pre-Silicon UART Testbench for `q51_ulx3s_top`
// Drives real 8N1 serial bitstreams over ftdi_txd / ftdi_rxd (fast sim baud divider = 8)
// covering PING, r=2 BCH(47,35,t=2) encode + 2-bit-fault decode, fail-closed NaN rejection,
// and Q51 x Q51 two-mode Boolean mixing over UART.

`timescale 1ns/1ps

module tb_q51_ulx3s_uart;
    localparam SIM_CLKS_PER_BIT = 8;

    reg        clk_25mhz = 1'b0;
    reg        ftdi_txd  = 1'b1;
    wire       ftdi_rxd;
    wire [7:0] led;
    wire       wifi_gpio0;

    q51_ulx3s_top #(.CLKS_PER_BIT(SIM_CLKS_PER_BIT)) dut (
        .clk_25mhz  (clk_25mhz),
        .ftdi_txd   (ftdi_txd),
        .ftdi_rxd   (ftdi_rxd),
        .led        (led),
        .wifi_gpio0 (wifi_gpio0)
    );

    always #20 clk_25mhz = ~clk_25mhz; // 25 MHz

    task uart_send_byte;
        input [7:0] b;
        integer i;
        begin
            ftdi_txd = 1'b0; // start bit
            repeat (SIM_CLKS_PER_BIT) @(posedge clk_25mhz);
            for (i = 0; i < 8; i = i + 1) begin
                ftdi_txd = b[i];
                repeat (SIM_CLKS_PER_BIT) @(posedge clk_25mhz);
            end
            ftdi_txd = 1'b1; // stop bit
            repeat (SIM_CLKS_PER_BIT) @(posedge clk_25mhz);
        end
    endtask

    task uart_recv_byte;
        output [7:0] b;
        integer i;
        begin
            @(negedge ftdi_rxd);
            repeat (SIM_CLKS_PER_BIT / 2) @(posedge clk_25mhz); // center of start bit
            for (i = 0; i < 8; i = i + 1) begin
                repeat (SIM_CLKS_PER_BIT) @(posedge clk_25mhz);
                b[i] = ftdi_rxd;
            end
            repeat (SIM_CLKS_PER_BIT) @(posedge clk_25mhz); // stop bit
        end
    endtask

    reg [7:0]  rx_buf [0:10];
    reg [63:0] rx_data64;
    reg [63:0] enc_result;
    integer    k;
    integer    pass_cnt = 0;
    integer    fail_cnt = 0;

    task send_cmd_and_recv;
        input [7:0]  op;
        input [7:0]  flags;
        input [63:0] d64;
        begin
            fork
                begin
                    uart_send_byte(8'hA5);
                    uart_send_byte(op);
                    uart_send_byte(flags);
                    uart_send_byte(d64[63:56]);
                    uart_send_byte(d64[55:48]);
                    uart_send_byte(d64[47:40]);
                    uart_send_byte(d64[39:32]);
                    uart_send_byte(d64[31:24]);
                    uart_send_byte(d64[23:16]);
                    uart_send_byte(d64[15:8]);
                    uart_send_byte(d64[7:0]);
                end
                begin
                    for (k = 0; k < 11; k = k + 1)
                        uart_recv_byte(rx_buf[k]);
                end
            join
            rx_data64 = {rx_buf[3], rx_buf[4], rx_buf[5], rx_buf[6],
                         rx_buf[7], rx_buf[8], rx_buf[9], rx_buf[10]};
        end
    endtask

    initial begin
        repeat (25) @(posedge clk_25mhz); // wait past POR

        // 1. PING (0x01)
        send_cmd_and_recv(8'h01, 8'h00, 64'd0);
        if (rx_buf[0] !== 8'h5A || rx_buf[1] !== 8'h01 || rx_buf[2] !== 8'h00 || rx_data64[63:32] !== 32'h5135_3131) begin
            $display("FAIL [UART PING] resp=%h %h %h data=%h", rx_buf[0], rx_buf[1], rx_buf[2], rx_data64);
            fail_cnt = fail_cnt + 1;
        end else begin
            pass_cnt = pass_cnt + 1;
        end

        // 2. SQUEEZED ENCODE r=2 BCH(47,35,t=2), lane=2, payload=0x5a7c0de20
        send_cmd_and_recv(8'h02, {2'd2, 2'd0, 4'd2}, 64'h0000_0005_a7c0_de20);
        enc_result = rx_data64;
        if (rx_buf[0] !== 8'h5A || rx_buf[2] !== 8'h02 || enc_result == 64'd0) begin
            $display("FAIL [UART BCH ENC] status=%h ieee=%h", rx_buf[2], enc_result);
            fail_cnt = fail_cnt + 1;
        end else begin
            pass_cnt = pass_cnt + 1;
        end

        // 3. SQUEEZED DECODE r=2 with 2-bit fault injected directly into IEEE-754 mantissa (bits 2 and 10 -> valid 2^-43 grid steps!)
        send_cmd_and_recv(8'h03, {2'd2, 6'd0}, enc_result ^ 64'h0000_0000_0000_0404);
        // status = {corr_count=2 (2'b10), 1'b0, err=0, lane=2 (4'h2)} = 8'h82
        if (rx_buf[0] !== 8'h5A || rx_buf[2] !== 8'h82 || rx_data64 !== 64'h0000_0005_a7c0_de20) begin
            $display("FAIL [UART BCH DEC 2-BIT REPAIR] status=%h payload=%h", rx_buf[2], rx_data64);
            fail_cnt = fail_cnt + 1;
        end else begin
            pass_cnt = pass_cnt + 1;
        end

        // 4. FAIL-CLOSED NaN DECODE over UART
        send_cmd_and_recv(8'h03, {2'd1, 6'd0}, 64'h7ff8_0000_0000_0000);
        if (rx_buf[0] !== 8'h5A || rx_buf[2][4] !== 1'b1 || rx_data64 !== 64'd0) begin
            $display("FAIL [UART FAIL-CLOSED NaN] status=%h payload=%h", rx_buf[2], rx_data64);
            fail_cnt = fail_cnt + 1;
        end else begin
            pass_cnt = pass_cnt + 1;
        end

        // 5. TWO-MODE Q51 x Q51 MIX over UART
        send_cmd_and_recv(8'h04, 8'h00, 64'h0005_5555_5555_5555);
        send_cmd_and_recv(8'h05, 8'h00, 64'h0002_aaaa_aaaa_aaaa);
        if (rx_buf[0] !== 8'h5A || rx_data64 !== 64'h0007_ffff_ffff_ffff) begin
            $display("FAIL [UART TWO-MODE U] data=%h", rx_data64);
            fail_cnt = fail_cnt + 1;
        end else begin
            pass_cnt = pass_cnt + 1;
        end

        $display("============================================================");
        $display("GATE 3 PRE-SILICON UART SUMMARY: PASS=%0d  FAIL=%0d", pass_cnt, fail_cnt);
        $display("============================================================");
        if (fail_cnt != 0)
            $finish_and_return(1);
        $finish;
    end
endmodule
