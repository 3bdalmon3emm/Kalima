import yauzl from "yauzl";

// Random access to a ZIP on disk: the list of its entries is read once and
// each entry only when asked for, so a file of hundreds of megabytes never
// sits in memory.

export class ZipError extends Error {}

export interface ZipOnDisk {
  names: string[];
  size(name: string): number;
  read(name: string): Promise<Buffer>;
  close(): void;
}

export function openZip(file: string): Promise<ZipOnDisk> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { autoClose: false, lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(new ZipError("not_zip"));
      const entries = new Map<string, yauzl.Entry>();
      zip.on("error", () => { zip.close(); reject(new ZipError("not_zip")); });
      zip.on("entry", (e: yauzl.Entry) => {
        if (!e.fileName.endsWith("/")) entries.set(e.fileName, e);
        zip.readEntry();
      });
      zip.on("end", () => resolve({
        names: [...entries.keys()],
        size: (name) => entries.get(name)?.uncompressedSize ?? 0,
        read: (name) => new Promise((ok, fail) => {
          const entry = entries.get(name);
          if (!entry) return fail(new ZipError("no_entry"));
          zip.openReadStream(entry, (e, stream) => {
            if (e || !stream) return fail(new ZipError("bad_entry"));
            const chunks: Buffer[] = [];
            stream.on("data", (c: Buffer) => chunks.push(c));
            stream.on("error", () => fail(new ZipError("bad_entry")));
            stream.on("end", () => ok(Buffer.concat(chunks)));
          });
        }),
        close: () => zip.close(),
      }));
      zip.readEntry();
    });
  });
}
