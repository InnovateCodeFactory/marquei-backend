import { RedisService } from '@app/shared/modules/redis/redis.service';
import { Injectable } from '@nestjs/common';
import { SocialChallengeStore, SocialRateLimiter } from '../ports';
import { SocialChallenge } from '../social.types';

const challengeKey = (id: string) => `social:challenge:${id}`;

// GET + DEL numa operação só: o desafio vale para uma única tentativa.
const GET_AND_DELETE = `
  local v = redis.call('GET', KEYS[1])
  if v then redis.call('DEL', KEYS[1]) end
  return v
`;

// Contador com janela fixa; o EXPIRE só é posto na primeira batida.
const HIT_COUNTER = `
  local c = redis.call('INCR', KEYS[1])
  if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
  return c
`;

@Injectable()
export class RedisSocialChallengeStore extends SocialChallengeStore {
  constructor(private readonly redis: RedisService) {
    super();
  }

  async save(challenge: SocialChallenge, ttlSeconds: number): Promise<void> {
    await this.redis.set({
      key: challengeKey(challenge.id),
      value: JSON.stringify(challenge),
      ttlInSeconds: ttlSeconds,
    });
  }

  async consume(id: string): Promise<SocialChallenge | null> {
    const raw = await this.redis.evalLua<string | null>({
      script: GET_AND_DELETE,
      keys: [challengeKey(id)],
    });
    if (!raw) return null;
    try {
      return JSON.parse(raw) as SocialChallenge;
    } catch {
      return null;
    }
  }
}

@Injectable()
export class RedisSocialRateLimiter extends SocialRateLimiter {
  constructor(private readonly redis: RedisService) {
    super();
  }

  async allow(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<boolean> {
    const count = await this.redis.evalLua<number>({
      script: HIT_COUNTER,
      keys: [`social:rl:${key}`],
      args: [windowSeconds],
    });
    return Number(count) <= limit;
  }
}
