import { spawn } from 'child_process';
import path from 'path';

const MAX_PYTHON_BUFFER_CHARS = 512 * 1024; // 512 KB
const DEFAULT_PYTHON_TIMEOUT_MS = 15_000; // 15s

export async function runPythonValidator(
  command: string,
  params: any = {},
  options: { timeoutMs?: number } = {}
): Promise<any> {
  return new Promise((resolve, reject) => {
    const pythonScript = path.join(process.cwd(), 'python', 'grounding_validator.py');
    const timeoutMs = options.timeoutMs ?? DEFAULT_PYTHON_TIMEOUT_MS;

    let pythonProcess: ReturnType<typeof spawn>;
    try {
      pythonProcess = spawn('python3', [pythonScript]);
    } catch (spawnErr: any) {
      return reject(new Error(`Failed to spawn Python process: ${spawnErr?.message || spawnErr}`));
    }

    let output = '';
    let error = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        pythonProcess.kill('SIGKILL');
      } catch {}
      reject(new Error(`Python validator timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    pythonProcess.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Python process error: ${err.message}`));
    });

    if (pythonProcess.stdin) {
      try {
        pythonProcess.stdin.write(JSON.stringify({ command, params }));
        pythonProcess.stdin.end();
      } catch (writeErr: unknown) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Failed to send data to Python stdin: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`));
        return;
      }
    }

    pythonProcess.stdout?.on('data', (data) => {
      if (output.length < MAX_PYTHON_BUFFER_CHARS) {
        output += data.toString();
      }
    });

    pythonProcess.stderr?.on('data', (data) => {
      if (error.length < MAX_PYTHON_BUFFER_CHARS) {
        error += data.toString();
      }
    });

    pythonProcess.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      if (code !== 0) {
        reject(new Error(error || `Python script exited with code ${code}`));
      } else {
        try {
          resolve(JSON.parse(output));
        } catch {
          reject(new Error('Failed to parse Python response'));
        }
      }
    });
  });
}
