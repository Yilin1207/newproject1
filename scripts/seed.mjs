import nextEnv from "@next/env";
import { PrismaClient } from "@prisma/client";
nextEnv.loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");
const client = new PrismaClient();
try {
  await client.achievement_definitions.createMany({
    skipDuplicates: true,
    data: [
      {
        id: "cooperative-veteran",
        name: "Опытный сосед",
        metric: "games",
        threshold: 50,
      },
      {
        id: "district-hero",
        name: "Герой района",
        metric: "wins",
        threshold: 10,
      },
    ],
  });
  console.log("Development achievement catalogue is ready.");
} finally {
  await client.$disconnect();
}
