// A fresh loopback listener per sign-in. Only the PKCE challenge and public
// state leave this process before the browser has returned an approval.
const LISTEN = `
import base64, hashlib, http.server, json, re, secrets, time
from urllib.parse import parse_qs

verifier = secrets.token_urlsafe(32)
state = secrets.token_urlsafe(32)
challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

class Callback(http.server.BaseHTTPRequestHandler):
    timeout = 3
    def log_message(self, *args): pass
    def answer(self, status, text):
        self.send_response(status)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(text.encode())
    def do_GET(self):
        if self.path != "/openwork" or self.headers.get("Host") != host:
            return self.answer(404,"")
        self.answer(200, """<!doctype html><title>S’more OpenWork</title><p>Checking the return…</p><script>
const body = location.hash.slice(1);
history.replaceState(null,"","/openwork");
fetch("/openwork", {method:"POST",body}).then(r => {
  document.querySelector("p").textContent = r.ok ? "Return to OpenWork to finish signing in" : "Start again in OpenWork";
}).catch(() => document.querySelector("p").textContent = "Start again in OpenWork");
</script>""")
    def do_POST(self):
        if self.path != "/openwork" or self.headers.get("Host") != host or self.headers.get("Origin") != "http://"+host:
            return self.answer(403,"")
        length = self.headers.get("Content-Length","")
        if not length.isdigit() or not 1 <= int(length) <= 256: return self.answer(400,"")
        fields = parse_qs(self.rfile.read(int(length)).decode("ascii",errors="replace"))
        codes = fields.get("code",[])
        if fields.get("state") != [state] or len(codes) != 1 or not re.fullmatch("[A-Za-z0-9_-]{43}",codes[0]): return self.answer(400,"")
        code = codes[0]
        self.server.approved = code
        self.answer(200,"")

with http.server.HTTPServer(("127.0.0.1",0),Callback) as server:
    server.timeout = 1
    server.approved = None
    host = "127.0.0.1:"+str(server.server_port)
    deadline = time.monotonic()+600
    print(json.dumps(dict(state=state,challenge=challenge,port=server.server_port)),flush=True)
    while not server.approved and time.monotonic() < deadline:
        server.handle_request()
    if server.approved and time.monotonic() < deadline:
        print(json.dumps(dict(code=server.approved,state=state,verifier=verifier)),flush=True)
`;

function listen(Process, onEvent) {
    const child = Process.Spawn({ program: "openwork-python", args: ["-I", "-u", "-c", LISTEN], timeout: 610 });
    let phase = "starting";
    // Process.Output delivers pipe chunks. A JSON line may span several callbacks.
    let buffer = "";
    child.Output.Connect((stream, text) => {
        if (stream !== "stdout" || (phase !== "starting" && phase !== "waiting")) return;
        buffer += text;
        while (buffer.includes("\n")) {
            const end = buffer.indexOf("\n");
            const line = buffer.slice(0, end);
            buffer = buffer.slice(end + 1);
            const result = JSON.parse(line);
            if (phase === "starting" && result.challenge) {
                phase = "waiting";
                onEvent({ phase, result });
            } else if (phase === "waiting" && result.code) {
                phase = "exchanging";
                onEvent({ phase, result });
            }
        }
    });
    child.Exited.Connect(() => {
        if (phase === "starting" || phase === "waiting") onEvent({ phase: "failed" });
    });
    return () => {
        phase = "cancelled";
        if (child.Running()) child.Kill();
    };
}

module.exports = { listen };
