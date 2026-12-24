WLS-BINARY/2
// Exact bytes: no implicit text, JSON or Unicode encoding.
BYTES_HEX ["payload","00616263ff"]
CONST ["start",1]
CONST ["end",4]
BYTES_SLICE ["message","payload","start","end"]
SHA256 ["digest","message"]
RETURN ["digest"]
