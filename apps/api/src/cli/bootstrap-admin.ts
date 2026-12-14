import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { z } from 'zod';
import { assertLeastPrivilegeDbRole } from '../db/client.js';
import { generateUuidV7 } from '../db/schema.js';
import { hashPassword } from '../security/password.js';

const bootstrapInputSchema = z.object({
  email: z.string().trim().email('E-mail de administrador inválido').max(320),
  password: z
    .string()
    .min(10, 'Senha do super_admin deve ter no mínimo 10 caracteres')
    .max(128, 'Senha do super_admin deve ter no máximo 128 caracteres'),
  name: z
    .string()
    .trim()
    .min(2, 'Nome deve ter no mínimo 2 caracteres')
    .max(120)
    .default('Administrador QFlow'),
});

export interface BootstrapAdminInput {
  readonly email?: string;
  readonly password?: string;
  readonly name?: string;
  readonly ip?: string;
  readonly resolveInteractive?: () => Promise<{
    readonly email: string;
    readonly password: string;
    readonly name?: string;
  }>;
}

export interface BootstrapAdminResult {
  readonly status: 'created' | 'already_exists';
  readonly usuario: {
    readonly id: string;
    readonly email: string;
    readonly nome: string;
  };
}

interface ExistingAdminRow {
  id: string;
  email: string;
  nome: string;
}

/**
 * Idempotently creates the initial `super_admin` user under
 * `SET LOCAL app.rls_mode = 'platform_admin'` and records an entry in
 * `auditoria_plataforma` in the same transaction.
 */
export async function bootstrapSuperAdmin(
  sql: postgres.Sql,
  input: BootstrapAdminInput = {},
): Promise<BootstrapAdminResult> {
  return sql.begin(async (txRaw) => {
    const tx = txRaw as unknown as postgres.Sql;
    await tx`SELECT set_config('app.organizacao_id', '', true)`;
    await tx`SELECT set_config('app.rls_mode', 'platform_admin', true)`;
    await tx`SELECT pg_advisory_xact_lock(hashtext('qflow:bootstrap_super_admin'))`;

    const existingRows = await tx<ExistingAdminRow[]>`
      SELECT id, email, nome
      FROM usuarios
      WHERE papel = 'super_admin' AND ativo = true
      ORDER BY criado_em ASC
      LIMIT 1
    `;

    const existing = existingRows[0];
    if (existing) {
      return {
        status: 'already_exists',
        usuario: {
          id: existing.id,
          email: existing.email,
          nome: existing.nome,
        },
      };
    }

    let rawEmail = input.email;
    let rawPassword = input.password;
    let rawName = input.name;

    if ((!rawEmail || !rawPassword) && input.resolveInteractive) {
      const prompted = await input.resolveInteractive();
      rawEmail = rawEmail ?? prompted.email;
      rawPassword = rawPassword ?? prompted.password;
      rawName = rawName ?? prompted.name;
    }

    const parsed = bootstrapInputSchema.parse({
      email: rawEmail,
      password: rawPassword,
      name: rawName && rawName.trim() !== '' ? rawName : undefined,
    });

    const normalizedEmail = parsed.email.toLowerCase();
    const passwordHash = await hashPassword(parsed.password);
    const adminId = generateUuidV7();
    const auditIp = input.ip ?? '127.0.0.1';

    const inserted = await tx<ExistingAdminRow[]>`
      INSERT INTO usuarios (
        id,
        organizacao_id,
        nome,
        email,
        senha_hash,
        papel,
        ativo
      )
      VALUES (
        ${adminId},
        NULL,
        ${parsed.name},
        ${normalizedEmail},
        ${passwordHash},
        'super_admin',
        true
      )
      RETURNING id, email, nome
    `;

    const created = inserted[0]!;
    await tx`
      INSERT INTO auditoria_plataforma (
        id,
        ator_super_admin_id,
        organizacao_alvo_id,
        acao,
        payload,
        ip
      )
      VALUES (
        ${generateUuidV7()},
        ${created.id},
        NULL,
        'bootstrap_super_admin',
        ${JSON.stringify({
          email: created.email,
          nome: created.nome,
          origem: 'cli_bootstrap_admin',
        })}::jsonb,
        ${auditIp}
      )
    `;

    return {
      status: 'created',
      usuario: {
        id: created.id,
        email: created.email,
        nome: created.nome,
      },
    };
  }) as Promise<BootstrapAdminResult>;
}

function promptLine(rl: readline.Interface, label: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(label, (answer) => resolve(answer));
  });
}

function promptHidden(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Interactive password prompt requires a TTY'));
      return;
    }
    process.stdout.write(label);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();

    let value = '';
    const onData = (chunk: Buffer) => {
      const str = chunk.toString('utf8');
      for (const ch of str) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(Boolean(wasRaw));
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          reject(new Error('Aborted by user'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
        } else {
          value += ch;
        }
      }
    };

    stdin.on('data', onData);
  });
}

async function promptInteractiveCredentials(): Promise<{
  readonly email: string;
  readonly password: string;
  readonly name?: string;
}> {
  if (!process.stdin.isTTY) {
    throw new Error(
      'Missing credentials: set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD or run in an interactive TTY.',
    );
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  try {
    const email = (await promptLine(rl, 'Super Admin Email: ')).trim();
    const nameInput = (await promptLine(rl, 'Super Admin Name [Administrador QFlow]: ')).trim();
    rl.close();

    const password = await promptHidden('Super Admin Password (min 10 chars): ');
    const confirm = await promptHidden('Confirm Password: ');
    if (password !== confirm) {
      throw new Error('Passwords do not match');
    }

    return {
      email,
      password,
      name: nameInput || undefined,
    };
  } finally {
    rl.close();
  }
}

export function parseBootstrapArgs(argv: readonly string[]): {
  readonly email?: string;
  readonly name?: string;
} {
  let email: string | undefined;
  let name: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--email' && argv[i + 1]) {
      email = argv[i + 1];
      i += 1;
    } else if (arg === '--name' && argv[i + 1]) {
      name = argv[i + 1];
      i += 1;
    }
  }
  return { email, name };
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('ERROR: DATABASE_URL is required (must connect as qflow_app).');
    process.exit(1);
  }

  const cliArgs = parseBootstrapArgs(process.argv.slice(2));
  const sql = postgres(databaseUrl, {
    max: 1,
    idle_timeout: 5,
    connect_timeout: 15,
    onnotice: () => {},
  });

  try {
    await assertLeastPrivilegeDbRole(sql);
    const result = await bootstrapSuperAdmin(sql, {
      email: cliArgs.email ?? process.env.BOOTSTRAP_ADMIN_EMAIL?.trim(),
      password: process.env.BOOTSTRAP_ADMIN_PASSWORD,
      name: cliArgs.name ?? process.env.BOOTSTRAP_ADMIN_NAME?.trim(),
      resolveInteractive: promptInteractiveCredentials,
    });
    console.log(JSON.stringify(result));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((error) => {
    console.error('bootstrap-admin failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
