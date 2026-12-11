/**
 * MCP server mini, ditulis tangan biar kelihatan cara kerja protokolnya.
 *
 * MCP (Model Context Protocol) itu pada dasarnya JSON-RPC 2.0 lewat HTTP:
 *   - klien (Claude) POST satu pesan JSON ke satu URL,
 *   - server balas JSON.
 * Transport ini namanya "Streamable HTTP". Versi sederhana yang dipakai di
 * sini TIDAK pakai streaming (SSE) - cukup balas JSON biasa, itu valid.
 *
 * Pesan yang perlu kita tangani cuma 4:
 *   initialize                -> jabat tangan: versi protokol + kemampuan server
 *   notifications/initialized -> klien bilang "siap"; gak perlu dibalas isinya
 *   tools/list                -> daftar tool + JSON Schema argumennya
 *   tools/call                -> jalanin satu tool
 * (ditambah `ping`).
 *
 * File ini generik (gak tau apa-apa soal payslip). Tool-nya ada di opsTools.ts.
 */

export type JsonSchema = Record<string, unknown>;

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export type Tool = {
  name: string;
  description: string;
  /** JSON Schema argumen - ini yang dibaca Claude buat tau cara manggil tool. */
  inputSchema: JsonSchema;
  /**
   * Petunjuk buat klien (bukan jaminan keamanan): readOnlyHint = gak ngubah
   * data, destructiveHint = bisa ngubah/ngirim sesuatu yang gak bisa ditarik.
   */
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; title?: string };
  run: (args: Record<string, unknown>) => Promise<unknown>;
};

type RpcRequest = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

const VERSI_DIDUKUNG = ["2025-06-18", "2025-03-26", "2024-11-05"];

const text = (t: string, isError = false): ToolResult => ({
  content: [{ type: "text", text: t }],
  ...(isError && { isError: true }),
});

export function buatMcpServer(info: { name: string; version: string; instructions?: string }, tools: Tool[]) {
  const byName = new Map(tools.map((t) => [t.name, t]));

  /** Proses SATU pesan. Balikin null kalau itu notifikasi (gak ada balasan). */
  async function tangani(msg: RpcRequest): Promise<object | null> {
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
    const gagal = (code: number, message: string) => ({
      jsonrpc: "2.0",
      id: msg.id ?? null,
      error: { code, message },
    });

    // Notifikasi = pesan tanpa `id`. Gak boleh dibalas.
    if (msg.id === undefined) return null;

    switch (msg.method) {
      case "initialize": {
        const minta = String(msg.params?.protocolVersion ?? "");
        return ok({
          protocolVersion: VERSI_DIDUKUNG.includes(minta) ? minta : VERSI_DIDUKUNG[0],
          capabilities: { tools: {} },
          serverInfo: { name: info.name, version: info.version },
          ...(info.instructions && { instructions: info.instructions }),
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({
          tools: tools.map(({ name, description, inputSchema, annotations }) => ({
            name,
            description,
            inputSchema,
            ...(annotations && { annotations }),
          })),
        });
      case "tools/call": {
        const tool = byName.get(String(msg.params?.name ?? ""));
        if (!tool) return gagal(-32602, `Tool "${msg.params?.name}" tidak ada`);
        try {
          const hasil = await tool.run((msg.params?.arguments as Record<string, unknown>) ?? {});
          // Error "bisnis" (mis. validasi) dibalikin sebagai hasil isError=true
          // - bukan error protokol - biar Claude bisa baca dan memperbaiki.
          return ok(text(typeof hasil === "string" ? hasil : JSON.stringify(hasil, null, 2)));
        } catch (e) {
          return ok(text(e instanceof Error ? e.message : String(e), true));
        }
      }
      default:
        return gagal(-32601, `Method "${msg.method}" tidak dikenal`);
    }
  }

  /** Terima body JSON mentah (satu pesan atau batch) -> body balasan, atau null (202). */
  async function proses(body: unknown): Promise<object | object[] | null> {
    if (Array.isArray(body)) {
      const hasil = (await Promise.all(body.map((m) => tangani(m as RpcRequest)))).filter(Boolean) as object[];
      return hasil.length ? hasil : null;
    }
    if (!body || typeof body !== "object" || (body as RpcRequest).jsonrpc !== "2.0") {
      return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Bukan pesan JSON-RPC 2.0" } };
    }
    return tangani(body as RpcRequest);
  }

  return { proses };
}
