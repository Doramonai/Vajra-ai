import { spawn } from 'child_process';
import path from 'path';

export async function runPythonValidator(command: string, params: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const pythonScript = path.join(process.cwd(), 'python', 'grounding_validator.py');
    const pythonProcess = spawn('python3', [pythonScript]);

    let output = '';
    let error = '';

    pythonProcess.stdin.write(JSON.stringify({ command, params }));
    pythonProcess.stdin.end();

    pythonProcess.stdout.on('data', (data) => {
      output += data.toString();
    });

    pythonProcess.stderr.on('data', (data) => {
      error += data.toString();
    });

    pythonProcess.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(error || `Python script exited with code ${code}`));
      } else {
        try {
          resolve(JSON.parse(output));
        } catch (e) {
          reject(new Error('Failed to parse Python response'));
        }
      }
    });
  });
}
