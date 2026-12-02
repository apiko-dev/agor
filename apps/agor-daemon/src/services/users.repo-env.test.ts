/** Per-repo private env vars: write validation, DTO projection, and resolution. */

import { resolveUserEnvironment } from '@agor/core/config';
import { generateId, RepoRepository } from '@agor/core/db';
import type { RepoID, UserID, UUID } from '@agor/core/types';
import { describe, expect } from 'vitest';
import { dbTest } from '../../../../packages/core/src/db/test-helpers';
import { UsersService } from './users';

async function makeUser(service: UsersService): Promise<UserID> {
  const user = await service.create({
    email: `repo-env-${Math.random().toString(36).slice(2)}@test.local`,
    password: 'test-password-1234',
  });
  return user.user_id;
}

async function makeRepo(db: ConstructorParameters<typeof RepoRepository>[0]) {
  const repo = await new RepoRepository(db).create({
    repo_id: generateId() as UUID,
    slug: `repo-env-${generateId()}`,
    name: 'Repo env',
    repo_type: 'remote',
    remote_url: 'https://github.com/test/repo.git',
    local_path: `/tmp/${generateId()}`,
    default_branch: 'main',
  });
  return repo.repo_id as RepoID;
}

describe('UsersService per-repo env vars', () => {
  dbTest('stores values encrypted and projects only names', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const repoId = await makeRepo(db);
    const plaintext = 'repo-canary-value-that-must-never-be-serialized';

    const patched = await service.patch(userId, {
      env_vars: { DATABASE_URL: 'postgres://global' },
      repo_env_vars: { [repoId]: { DATABASE_URL: plaintext } },
    });

    expect(patched.repo_env_vars).toEqual({ [repoId]: { DATABASE_URL: { set: true } } });
    expect(JSON.stringify(patched)).not.toContain(plaintext);
    expect(JSON.stringify(await service.get(userId))).not.toContain(plaintext);

    expect((await resolveUserEnvironment(userId, db, { repoId })).DATABASE_URL).toBe(plaintext);
    expect((await resolveUserEnvironment(userId, db)).DATABASE_URL).toBe('postgres://global');
  });

  dbTest('null clears a var and drops the empty repo entry', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const repoId = await makeRepo(db);

    await service.patch(userId, { repo_env_vars: { [repoId]: { A: 'one', B: 'two' } } });
    const partial = await service.patch(userId, { repo_env_vars: { [repoId]: { A: null } } });
    expect(partial.repo_env_vars).toEqual({ [repoId]: { B: { set: true } } });

    const cleared = await service.patch(userId, { repo_env_vars: { [repoId]: { B: null } } });
    expect(cleared.repo_env_vars).toBeUndefined();
  });

  dbTest('leaves other repos and global vars untouched', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const repoA = await makeRepo(db);
    const repoB = await makeRepo(db);

    await service.patch(userId, {
      env_vars: { GLOBAL_VAR: 'g' },
      repo_env_vars: { [repoA]: { X: 'a' }, [repoB]: { X: 'b' } },
    });
    const patched = await service.patch(userId, { repo_env_vars: { [repoA]: { X: 'a2' } } });

    expect(Object.keys(patched.repo_env_vars ?? {}).sort()).toEqual([repoA, repoB].sort());
    expect(patched.env_vars?.GLOBAL_VAR).toBeDefined();
    expect((await resolveUserEnvironment(userId, db, { repoId: repoB })).X).toBe('b');
  });

  dbTest('rejects an unknown repo without writing anything', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const missingRepo = generateId() as RepoID;

    await expect(
      service.patch(userId, { repo_env_vars: { [missingRepo]: { X: 'value' } } })
    ).rejects.toMatchObject({ code: 400 });
    expect((await service.get(userId)).repo_env_vars).toBeUndefined();
  });

  dbTest('vars left from a deleted repo can still be deleted one by one', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const repoId = await makeRepo(db);
    await service.patch(userId, { repo_env_vars: { [repoId]: { A: 'one', B: 'two' } } });
    await new RepoRepository(db).delete(repoId);

    const partial = await service.patch(userId, { repo_env_vars: { [repoId]: { A: null } } });
    expect(partial.repo_env_vars).toEqual({ [repoId]: { B: { set: true } } });
    await expect(
      service.patch(userId, { repo_env_vars: { [repoId]: { B: 'new' } } })
    ).rejects.toMatchObject({ code: 400 });
  });

  dbTest('applies the same name and value rules as global vars', async ({ db }) => {
    const service = new UsersService(db);
    const userId = await makeUser(service);
    const repoId = await makeRepo(db);

    await expect(
      service.patch(userId, { repo_env_vars: { [repoId]: { GITHUB_TOKEN: 'not a token' } } })
    ).rejects.toThrow(/Invalid GITHUB_TOKEN/);
    await expect(
      service.patch(userId, { repo_env_vars: { [repoId]: { 'BAD NAME': 'x' } } })
    ).rejects.toThrow(/Cannot set environment variable/);
  });
});
