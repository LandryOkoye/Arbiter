import "dotenv/config";
import "reflect-metadata";
import { Logger, ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { AppModule } from "./app.module";
import { assertNavOracleConfigured } from "./oracle/nav-oracle";

// Load workspace root .env when started from apps/api or repo root.
loadEnv({ path: resolve(process.cwd(), ".env") });
loadEnv({ path: resolve(process.cwd(), "../../.env") });

// Serialize Prisma BigInt columns cleanly in JSON responses.
(BigInt.prototype as unknown as { toJSON: () => string }).toJSON = function () {
  return this.toString();
};

async function bootstrap() {
  const logger = new Logger("Bootstrap");
  try {
    assertNavOracleConfigured();
  } catch (error) {
    logger.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: process.env.CORS_ORIGIN?.split(",") ?? true,
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Arbiter Control Plane API")
    .setDescription(
      "Spring Boot-style NestJS gateway for Arbiter: Treasury Vaults, Policy & Risk Passport, Async Saga intents, Gear A solver auctions, Clearing Ledger, and Protocol 30 health.",
    )
    .setVersion("0.1.0")
    .build();
  const doc = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("docs", app, doc);

  const port = Number(process.env.API_PORT ?? 4000);
  await app.listen(port);
  logger.log(`Arbiter API listening on http://localhost:${port} (Swagger: /docs)`);
}

bootstrap();
