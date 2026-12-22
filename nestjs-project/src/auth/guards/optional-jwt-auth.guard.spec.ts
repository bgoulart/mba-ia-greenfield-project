import { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

describe('OptionalJwtAuthGuard', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  const guard = new OptionalJwtAuthGuard(jwtService);

  async function run(authorization?: string) {
    const request: { headers: object; user?: unknown } = {
      headers: { authorization },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    const allowed = await guard.canActivate(context);
    return { allowed, user: request.user };
  }

  it('should allow a request without a token as anonymous', async () => {
    await expect(run()).resolves.toEqual({ allowed: true, user: undefined });
  });

  it('should allow a request with an invalid token as anonymous', async () => {
    const forged = new JwtService({ secret: 'other' }).sign({ sub: 'user' });

    await expect(run(`Bearer ${forged}`)).resolves.toEqual({
      allowed: true,
      user: undefined,
    });
  });

  it('should set the user from a valid token', async () => {
    const token = jwtService.sign({ sub: 'user-id' });

    const result = await run(`Bearer ${token}`);

    expect(result.user).toMatchObject({ sub: 'user-id' });
  });
});
