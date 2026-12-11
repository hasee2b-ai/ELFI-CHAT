import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
} from "@nestjs/common";

export interface ReadinessProbe {
  isReady(): Promise<boolean>;
}

@Controller("health")
export class HealthController {
  constructor(
    @Inject("DATABASE_READINESS") private readonly database: ReadinessProbe,
  ) {}

  @Get("live")
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    if (!(await this.database.isReady())) {
      throw new HttpException(
        { status: "unavailable" },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { status: "ok" };
  }
}
