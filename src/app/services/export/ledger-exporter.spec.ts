import { TestBed } from '@angular/core/testing';
import { DB_WORKER_FACTORY, DbService } from '@services/db/db-service';
import { FileSaver, type FileToSave } from '@services/files/file-saver';
import { IMPORT_WORKER_FACTORY } from '@services/import/statement-reader';
import { read } from 'xlsx';
import { inProcessDbWorker } from '../../../testing/in-process-db-worker';
import { inProcessImportWorker } from '../../../testing/in-process-import-worker';
import type { InProcessWorker } from '../../../testing/in-process-worker';
import { LedgerExporter, type LedgerExportRequest } from './ledger-exporter';

describe('LedgerExporter', () => {
  async function setup() {
    const saved: { file: FileToSave; bytes: Uint8Array<ArrayBuffer> }[] = [];
    const saver = {
      cancel: false,
      fail: false,
      async save(file: FileToSave, content: () => Promise<Uint8Array<ArrayBuffer>>) {
        if (this.cancel) return false;
        if (this.fail) throw new Error('disco lleno');
        saved.push({ file, bytes: await content() });
        return true;
      },
    };
    const workers: InProcessWorker[] = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: DB_WORKER_FACTORY, useValue: inProcessDbWorker },
        { provide: FileSaver, useValue: saver },
        {
          provide: IMPORT_WORKER_FACTORY,
          useValue: () => {
            const worker = inProcessImportWorker();
            workers.push(worker);
            return worker;
          },
        },
      ],
    });
    const db = TestBed.inject(DbService);
    await db.openDemo();
    const [account] = await db.accounts();
    if (!account) throw new Error('la demo no tiene cuentas');
    const request: LedgerExportRequest = {
      year: 2026,
      accountId: account.id,
      accountName: 'Demo',
      language: 'ca',
      fileDescription: 'Llibre de despeses',
    };
    return { exporter: TestBed.inject(LedgerExporter), saved, saver, workers, request };
  }

  it('guarda el año de la cuenta como libro .xlsx y destruye el worker', async () => {
    const { exporter, saved, workers, request } = await setup();

    expect(await exporter.download(request)).toBe(true);

    expect(saved).toHaveLength(1);
    expect(saved[0]?.file).toMatchObject({
      name: 'despesa_2026_demo.xlsx',
      extension: '.xlsx',
      description: 'Llibre de despeses',
    });
    const book = read(saved[0]?.bytes ?? new Uint8Array(), { type: 'array' });
    expect(book.SheetNames[0]).toBe('2026');
    expect(book.SheetNames).toContain('Gener');
    expect(book.SheetNames.at(-1)).toBe('Plantilla');
    expect(exporter.saved()).toBe('despesa_2026_demo.xlsx');
    expect(exporter.error()).toBeNull();
    expect(exporter.busy()).toBe(false);
    expect(workers.map((w) => w.terminated())).toEqual([true]);
  });

  it('avisa si no hay movimientos ese año', async () => {
    const { exporter, saved, request } = await setup();

    await exporter.download({ ...request, year: 1999 });

    expect(saved).toEqual([]);
    expect(exporter.error()).toBe('sin-movimientos');
    exporter.clearResult();
    expect(exporter.error()).toBeNull();
  });

  it('si se cancela el diálogo no da nada por guardado', async () => {
    const { exporter, saver, request } = await setup();
    saver.cancel = true;

    expect(await exporter.download(request)).toBe(false);
    expect(exporter.saved()).toBeNull();
  });

  it('cualquier otro fallo queda como desconocido', async () => {
    const { exporter, saver, request } = await setup();
    saver.fail = true;

    await exporter.download(request);

    expect(exporter.error()).toBe('desconocido');
    expect(exporter.busy()).toBe(false);
  });
});
