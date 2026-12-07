import { readFile } from "node:fs/promises";
import nextEnv from "@next/env";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
if (!process.env.DATABASE_URL) throw new Error("Задайте DATABASE_URL для подключения к PostgreSQL.");
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
try {
  const sql = await readFile(new URL("../db/report.sql", import.meta.url), "utf8");
  await client.connect();
  await client.query("BEGIN READ ONLY");
  const sections = await client.query(sql);
  await client.query("COMMIT");
  const titles = ["Число записей", "Сохранённые партии и участники", "Личные результаты завершённых партий"];
  for (const [index, section] of sections.entries()) {
    console.log(titles[index]);
    if (section.rows.length) console.table(section.rows);
    else console.log("Записей пока нет.");
  }
} finally {
  await client.end();
}
