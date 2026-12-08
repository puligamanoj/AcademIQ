import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import ExcelJS from 'exceljs';
import { parseStudentMasterBuffer } from '../services/datasetParser.ts';

async function buildStudentMasterXlsx(hallTickets: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Students');
  ws.addRow(['S.No', 'Hall Ticket No', 'Full Name', 'Email', 'Department', 'Year', 'Semester', 'Section']);
  hallTickets.forEach((ht, idx) => {
    ws.addRow([
      idx + 1,
      ht,
      `Student ${idx + 1}`,
      `${ht.toLowerCase()}@college.edu`,
      'COMPUTER SCIENCE AND ENGINEERING',
      'III',
      'I',
      idx < 50 ? 'I' : 'III',
    ]);
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Student Management Database Synchronization Workflow', () => {
  const originalCwd = process.cwd();
  const originalMongoUri = process.env.MONGODB_URI;
  let tempDir = '';

  before(() => {
    delete process.env.MONGODB_URI;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'academiq-stu-sync-'));
    fs.mkdirSync(path.join(tempDir, 'server', 'data'), { recursive: true });
    process.chdir(tempDir);
  });

  after(() => {
    process.chdir(originalCwd);
    if (originalMongoUri !== undefined) {
      process.env.MONGODB_URI = originalMongoUri;
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('synchronizes 100 imported students -> delete 20 (80) -> delete all (0) -> import new -> prevents duplicates', async () => {
    const { dataStore } = await import('../db/store.ts');
    await dataStore.init();

    // 1. Import 100 student records (with duplicate + header-token guard)
    const hts100 = Array.from({ length: 100 }, (_, i) =>
      `24501A05${String(i + 1).padStart(2, '0')}`
    );
    const buf100 = await buildStudentMasterXlsx(['HALLTICKETNO', ...hts100, hts100[0]]);
    const parsed100 = await parseStudentMasterBuffer(buf100, 'students-100.xlsx');
    assert.equal(parsed100.length, 100, 'Header token and duplicate Hall Ticket must be skipped');

    for (const item of parsed100) {
      await dataStore.upsertStudent({ ...item, source: 'master' });
    }

    const list100 = await dataStore.listStudents();
    assert.equal(list100.length, 100);

    // 2. Delete 20 student records -> verify only 80 appear
    const toDelete20 = hts100.slice(0, 20);
    for (const ht of toDelete20) {
      const ok = await dataStore.deleteStudent(ht);
      assert.equal(ok, true);
    }

    const list80 = await dataStore.listStudents();
    assert.equal(list80.length, 80);
    for (const ht of toDelete20) {
      assert.equal(
        list80.some((s) => s.hallTicketNo === ht),
        false,
        `Deleted student ${ht} must not reappear`
      );
    }

    // 3. Re-query (simulating page refresh) -> verify count remains 80
    const list80Refresh = await dataStore.listStudents();
    assert.equal(list80Refresh.length, 80);

    // 4. Delete all remaining student records -> verify zero students remain
    for (const s of list80Refresh) {
      await dataStore.deleteStudent(s.hallTicketNo);
    }
    const list0 = await dataStore.listStudents();
    assert.equal(list0.length, 0);

    // 5. Import 15 new student records -> verify only those 15 appear (no old deleted ones)
    const new15 = Array.from({ length: 15 }, (_, i) =>
      `25505A05${String(i + 1).padStart(2, '0')}`
    );
    const buf15 = await buildStudentMasterXlsx(new15);
    const parsed15 = await parseStudentMasterBuffer(buf15, 'students-new-15.xlsx');
    assert.equal(parsed15.length, 15);
    for (const item of parsed15) {
      await dataStore.upsertStudent({ ...item, source: 'master' });
    }

    const list15 = await dataStore.listStudents();
    assert.equal(list15.length, 15);
    assert.deepEqual(
      list15.map((s) => s.hallTicketNo).sort(),
      [...new15].sort()
    );

    // 6. Verify upsert prevents duplicates by Hall Ticket Number
    const dupCheck = await dataStore.upsertStudent({
      hallTicketNo: new15[0],
      fullName: 'Updated Name',
      source: 'manual',
    });
    assert.equal(dupCheck.created, false);
    const afterDup = await dataStore.listStudents();
    assert.equal(afterDup.length, 15);
  });

  it('cleans up dataset-auto-created students when dataset is deleted while preserving master/registered students', async () => {
    const { dataStore } = await import('../db/store.ts');
    await dataStore.init();

    // Clear existing students from previous test
    for (const s of await dataStore.listStudents()) {
      await dataStore.deleteStudent(s.hallTicketNo);
    }

    // Seed 1 master student (must be preserved) and 1 dataset-only student (must be removed with dataset)
    await dataStore.upsertStudent({
      hallTicketNo: '24501A0901',
      fullName: 'Master Student',
      section: 'I',
      source: 'master',
    });
    await dataStore.upsertStudent({
      hallTicketNo: '24501A0902',
      section: 'I',
      source: 'dataset',
    });

    const fDesc = await dataStore.createUploadedFile({
      originalFileName: 's1-desc.xlsx',
      category: 'descriptive',
      assessmentName: 'Internal Descriptive-I',
      fileFormat: 'XLSX',
      academicMetadata: {
        programme: 'B.TECH',
        branch: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        assessmentName: 'Internal Descriptive-I',
      },
      recordCount: 2,
      matchedStudentCount: 1,
      unmatchedStudentCount: 1,
      flaggedCount: 0,
      validationStatus: 'verified',
      uploadedBy: 'teacher@college.edu',
      uploadedAt: new Date().toISOString(),
      fileHash: 'hash-sync-desc',
    });

    await dataStore.insertAcademicRecords([
      {
        hallTicketNo: '24501A0901',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 13,
        maxMarks: 15,
        percentage: 86.67,
        status: 'present',
        rawValue: '13',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: fDesc.id,
        importedAt: new Date().toISOString(),
      },
      {
        hallTicketNo: '24501A0902',
        assessmentName: 'Internal Descriptive-I',
        subjectCode: '23CS3501',
        subjectName: 'DWDM',
        marksObtained: 12,
        maxMarks: 15,
        percentage: 80,
        status: 'present',
        rawValue: '12',
        programme: 'B.TECH',
        department: 'CSE',
        year: 'III',
        semester: 'I',
        section: 'I',
        uploadFileId: fDesc.id,
        importedAt: new Date().toISOString(),
      },
    ]);

    assert.equal((await dataStore.listStudents()).length, 2);

    await dataStore.deleteUploadedDataset(fDesc.id);

    const remaining = await dataStore.listStudents();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].hallTicketNo, '24501A0901');
  });
});
