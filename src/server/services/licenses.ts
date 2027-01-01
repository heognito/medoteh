import { readFile } from "node:fs/promises";
import path from "node:path";
import { licenseIndexSchema, type License, type LicenseIndex, type LicenseList } from "../../contract/license.ts";
import { AppError } from "../errors.ts";

/** ビルドのときに `scripts/licenses/` が作るフォルダー。 */
const FOLDER = path.join(process.cwd(), ".licenses");

/** 一覧はイメージを作り直すまで変わらないので、1 度だけ読む。 */
let index: LicenseIndex | undefined;

async function readIndex(): Promise<LicenseIndex> {
  index ??= licenseIndexSchema.parse(JSON.parse(await readFile(path.join(FOLDER, "index.json"), "utf8")));
  return index;
}

/** このアプリと、一緒に配っているものの一覧を返す（R-55）。ID は一覧の中の番号で、版が変わると変わる。 */
export async function listLicenses(): Promise<LicenseList> {
  const entries = await readIndex();
  return {
    licenses: entries.map(({ kind, name, version, license }, position) => ({
      id: position + 1,
      kind,
      name,
      version,
      license,
    })),
  };
}

/**
 * 1 件のライセンスの文を返す。開くファイルは一覧に書かれたものだけで、要求の値からは作らない。
 * @throws {AppError} なければ `not_found`
 */
export async function getLicense(id: number): Promise<License> {
  const entry = (await readIndex())[id - 1];
  if (!entry) throw new AppError("not_found");
  const texts = await Promise.all(
    entry.texts.map(async ({ title, file }) => ({
      title,
      body: await readFile(path.join(FOLDER, "texts", file), "utf8"),
    })),
  );
  return { id, ...entry, texts };
}
