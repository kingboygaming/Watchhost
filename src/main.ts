import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureNestApp } from './bootstrap';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const { port } = configureNestApp(app);
  await app.listen(port, '0.0.0.0');
  // eslint-disable-next-line no-console
  console.log(`SV Health Watch Backend listening on port ${port}`);
}

bootstrap();
