interface NodeChildProcessStreamLike {
  on(event: 'error', listener: (err: Error) => void): void;
  on(event: 'data', listener: (data: Uint8Array | string) => void): void;
  write(chunk: string): boolean;
  end(): void;
}

interface NodeChildProcessLike {
  stdin?: NodeChildProcessStreamLike | null;
  stdout?: NodeChildProcessStreamLike | null;
  stderr?: NodeChildProcessStreamLike | null;
  kill(signal?: string | number): boolean;
  on(event: 'error', listener: (err: Error) => void): void;
  on(event: 'close', listener: (code: number | null) => void): void;
}

interface NodeChildProcessModuleLike {
  spawn?: (
    command: string,
    args: string[],
    options: { stdio: ['pipe', 'pipe', 'pipe'] }
  ) => NodeChildProcessLike;
}

interface NodePathModuleLike {
  resolve: (...segments: string[]) => string;
}

type NodeProcessWithBuiltin = NodeJS.Process & {
  getBuiltinModule?: <M = unknown>(id: string) => M | undefined;
};

const getNodeBuiltin = <T = unknown>(id: string): T | null => {
  if (typeof window !== 'undefined') return null;
  try {
    const proc: NodeProcessWithBuiltin | null =
      typeof process !== 'undefined' ? (process as NodeProcessWithBuiltin) : null;
    if (proc && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule<T>(id) ?? null;
    }
  } catch {
    // Non-Node runtimes (e.g., Vite browser bundle)
  }
  return null;
};

const MAX_PYTHON_BUFFER_CHARS = 512 * 1024; // 512 KB
const DEFAULT_PYTHON_TIMEOUT_MS = 15_000; // 15s

/**
 * Shared, browser-safe hardened bridge for invoking `python/grounding_validator.py`.
 * Enforces runtime spawn guards, stdin EPIPE protection, strict stdout/stderr caps,
 * timeout SIGKILL cleanup, and strict JSON response parsing.
 */
export async function runPythonGroundingPayload(
  payload: Record<string, unknown>,
  options: { timeoutMs?: number } = {}
): Promise<Record<string, unknown>> {
  const spawn = getNodeBuiltin<NodeChildProcessModuleLike>('node:child_process')?.spawn ?? null;
  const pathMod = getNodeBuiltin<NodePathModuleLike>('node:path') ?? null;
  if (typeof spawn !== 'function' || !pathMod || typeof process === 'undefined') {
    throw new Error('Python runtime unavailable in this environment');
  }

  const pythonScript = pathMod.resolve(process.cwd(), 'python', 'grounding_validator.py');
  const timeoutMs = options.timeoutMs ?? DEFAULT_PYTHON_TIMEOUT_MS;

  return new Promise((resolve, reject) => {
    let pythonProcess: NodeChildProcessLike;
    try {
      pythonProcess = spawn('python3', [pythonScript], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (spawnErr: unknown) {
      const msg = spawnErr instanceof Error ? spawnErr.message : String(spawnErr);
      reject(new Error(`Failed to spawn Python process: ${msg}`));
      return;
    }

    let output = '';
    let error = '';
    let settled = false;
    let outputOverflowed = false;

    const failAndKill = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        pythonProcess.kill('SIGKILL');
      } catch {}
      reject(err);
    };

    const timer = setTimeout(() => {
      failAndKill(new Error(`Python validator timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    pythonProcess.on('error', (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Python process error: ${err?.message || err}`));
    });

    if (pythonProcess.stdin) {
      pythonProcess.stdin.on('error', (stdinErr: Error) => {
        // Prevent unhandled EPIPE if python3 exits before stdin finishes writing
        failAndKill(new Error(`Python stdin error: ${stdinErr?.message || stdinErr}`));
      });
      try {
        pythonProcess.stdin.write(JSON.stringify(payload));
        pythonProcess.stdin.end();
      } catch (writeErr: unknown) {
        failAndKill(
          new Error(`Failed to send data to Python stdin: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`)
        );
        return;
      }
    }

    pythonProcess.stdout?.on('data', (data: Uint8Array | string) => {
      if (outputOverflowed) return;
      const chunk = typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
      if (output.length + chunk.length > MAX_PYTHON_BUFFER_CHARS) {
        outputOverflowed = true;
        failAndKill(new Error(`Python validator stdout exceeded ${MAX_PYTHON_BUFFER_CHARS} bytes`));
        return;
      }
      output += chunk;
    });

    pythonProcess.stderr?.on('data', (data: Uint8Array | string) => {
      if (error.length < MAX_PYTHON_BUFFER_CHARS) {
        const chunk = typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
        error += chunk.slice(0, MAX_PYTHON_BUFFER_CHARS - error.length);
      }
    });

    pythonProcess.on('close', (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (code !== 0) {
        reject(new Error(error.trim() || `Python script exited with code ${code}`));
      } else {
        try {
          resolve(JSON.parse(output.trim()) as Record<string, unknown>);
        } catch {
          reject(new Error('Failed to parse Python response'));
        }
      }
    });
  });
}

export async function runPythonValidator(
  command: string,
  params: Record<string, unknown> = {},
  options: { timeoutMs?: number } = {}
): Promise<Record<string, unknown>> {
  return runPythonGroundingPayload({ command, params }, options);
}
