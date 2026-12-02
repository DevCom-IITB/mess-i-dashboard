import { Component, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../auth.service';
import {
  CheckResult, FixPlan, LookupType, StudentCheckService, errorMessage
} from './student-check.service';

type InputType = 'auto' | LookupType;

interface BulkRow {
  roll: string;
  state: 'pending' | 'checking' | 'done' | 'error' | 'working';
  result?: CheckResult;
  error?: string;
  note?: string;
}

const BULK_LIMIT = 300;
const BULK_PARALLEL = 3;

@Component({
  selector: 'app-student-check',
  templateUrl: './student-check.component.html',
  styleUrls: ['./student-check.component.css']
})
export class StudentCheckComponent implements OnInit {
  app_bar_suffix = 'Verify Students';
  mode: 'single' | 'bulk' = 'single';

  // single
  inputType: InputType = 'auto';
  value = '';
  loading = false;
  error = '';
  result: CheckResult | null = null;
  plan: FixPlan | null = null;
  planNote = '';
  working = false;
  message = '';

  // bulk
  bulkText = '';
  rows: BulkRow[] = [];
  bulkRunning = false;
  bulkMessage = '';

  constructor(private auth: AuthService, private router: Router, private api: StudentCheckService) { }

  ngOnInit(): void {
    if (!this.auth.isLoggedIn() || !this.auth.isAdmin()) {
      this.router.navigate([this.auth.isLoggedIn() ? 'home' : 'login']);
    }
  }

  // ------------------------------------------------------------------ single

  detectType(value: string): LookupType {
    const v = value.trim();
    const compact = v.replace(/[\s:-]/g, '');
    if (v.includes(':')) return 'hex';
    if (/^\d{10}$/.test(v)) return 'csn';
    // 8 hex characters with a letter, unless it looks like a roll (e.g. 24B03351)
    if (/^[0-9a-f]{8}$/i.test(compact) && /[a-f]/i.test(compact) && !/^\d{2}[a-z]\d+$/i.test(v)) return 'hex';
    return 'roll';
  }

  get effectiveType(): LookupType {
    return this.inputType === 'auto' ? this.detectType(this.value) : this.inputType;
  }

  typeLabel(t: LookupType): string {
    return { roll: 'Roll number', csn: 'Card number (CSN)', hex: 'Hex' }[t];
  }

  async check(type: LookupType = this.effectiveType, value: string = this.value): Promise<void> {
    value = value.trim();
    if (!value) return;
    this.mode = 'single';
    this.value = value;
    this.loading = true;
    this.error = '';
    this.message = '';
    this.plan = null;
    try {
      this.result = await this.api.check(type, value);
    } catch (e) {
      this.result = null;
      this.error = errorMessage(e);
    } finally {
      this.loading = false;
    }
  }

  get studentRoll(): string | null {
    const r = this.result;
    return r?.records.find(x => x.is_student)?.roll ?? r?.asc?.roll ?? r?.query.roll ?? null;
  }

  async loadPlan(): Promise<void> {
    const roll = this.studentRoll;
    if (!roll) return;
    this.working = true;
    this.error = '';
    this.planNote = '';
    try {
      this.plan = await this.api.fixPlan(roll);
    } catch (e) {
      this.error = errorMessage(e);
    } finally {
      this.working = false;
    }
  }

  async applyPlan(): Promise<void> {
    if (!this.plan || !this.plan.changes.length) return;
    const n = this.plan.changes.length;
    const people = new Set(this.plan.changes.map(c => c.roll)).size;
    if (!window.confirm(`Apply ${n} change${n > 1 ? 's' : ''} to ${people} student${people > 1 ? 's' : ''} in the database?`)) return;
    this.working = true;
    this.error = '';
    try {
      const res = await this.api.applyFix(this.plan.roll, this.plan.changes);
      this.plan = null;
      await this.check('roll', res.plan.roll);
      this.message = `Applied ${res.applied} change${res.applied === 1 ? '' : 's'}.`;
    } catch (e: any) {
      if (e?.status === 409 && e?.error?.plan) {
        this.plan = e.error.plan;
        this.planNote = 'The data changed since this plan was made. This is the updated plan; review it and apply again.';
      } else {
        this.error = errorMessage(e);
      }
    } finally {
      this.working = false;
    }
  }

  async addStudent(): Promise<void> {
    const roll = this.result?.asc?.roll ?? this.result?.query.roll;
    if (!roll || !window.confirm(`Add ${roll} to the database from ASC?`)) return;
    this.working = true;
    this.error = '';
    try {
      this.result = await this.api.add(roll);
      this.value = roll;
      this.message = `Added ${roll}.`;
    } catch (e) {
      this.error = errorMessage(e);
    } finally {
      this.working = false;
    }
  }

  isMismatch(rec: any, field: string): boolean {
    return rec.is_student && rec.compare?.[field] === false;
  }

  fieldLabel(field: string): string {
    return { fullname: 'Name', serial: 'Card (hex)', hostel: 'Hostel', room: 'Room' }[field] ?? field;
  }

  // ------------------------------------------------------------------ bulk

  parseRolls(): string[] {
    const seen = new Set<string>();
    return this.bulkText.split(/[\s,;]+/).map(r => r.trim()).filter(r => {
      const k = r.toUpperCase();
      if (!r || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  async runBulk(): Promise<void> {
    const rolls = this.parseRolls();
    if (!rolls.length) return;
    if (rolls.length > BULK_LIMIT) {
      this.bulkMessage = `At most ${BULK_LIMIT} roll numbers at a time (you entered ${rolls.length}).`;
      return;
    }
    this.bulkMessage = '';
    this.rows = rolls.map(roll => ({ roll, state: 'pending' as const }));
    await this.forEachRow(this.rows, row => this.checkRow(row));
  }

  private async checkRow(row: BulkRow): Promise<void> {
    row.state = 'checking';
    try {
      row.result = await this.api.check('roll', row.roll);
      row.state = 'done';
    } catch (e) {
      row.error = errorMessage(e);
      row.state = 'error';
    }
  }

  private async forEachRow(rows: BulkRow[], fn: (r: BulkRow) => Promise<void>): Promise<void> {
    this.bulkRunning = true;
    let next = 0;
    const worker = async () => {
      while (next < rows.length) {
        await fn(rows[next++]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(BULK_PARALLEL, rows.length) }, worker));
    this.bulkRunning = false;
  }

  get missingRows(): BulkRow[] { return this.rows.filter(r => r.result?.can_add); }
  get fixableRows(): BulkRow[] { return this.rows.filter(r => r.result?.can_fix); }
  get okCount(): number { return this.rows.filter(r => r.state === 'done' && !r.result?.issues.length).length; }

  async addAllMissing(): Promise<void> {
    const rows = this.missingRows;
    if (!rows.length || !window.confirm(`Add ${rows.length} student(s) to the database from ASC?`)) return;
    await this.forEachRow(rows, async row => {
      row.state = 'working';
      try {
        row.result = await this.api.add(row.result!.asc!.roll);
        row.note = 'Added';
        row.state = 'done';
      } catch (e) {
        row.error = errorMessage(e);
        row.state = 'error';
      }
    });
    this.bulkMessage = `Added ${rows.filter(r => r.note === 'Added').length} of ${rows.length}.`;
  }

  /** Like manage.py bulkASCUpdate, but card conflicts are followed through to the other students too. */
  async fixAll(): Promise<void> {
    const rows = this.fixableRows;
    if (!rows.length || !window.confirm(
      `Update ${rows.length} student(s) from ASC?\n\nCard conflicts are fixed along the chain, so other students' cards may change too. ` +
      'Use "View" on a row to review one student before applying.')) return;
    let applied = 0;
    // one at a time: fixing one student can change another's plan
    this.bulkRunning = true;
    for (const row of rows) {
      row.state = 'working';
      try {
        const plan = await this.api.fixPlan(this.rowStudentRoll(row));
        const res = plan.changes.length ? await this.api.applyFix(plan.roll, plan.changes) : { applied: 0 };
        applied += res.applied;
        row.note = plan.unresolved.length
          ? `${res.applied} change(s), ${plan.unresolved.length} unresolved`
          : `${res.applied} change(s)`;
        row.result = await this.api.check('roll', row.roll);
        row.state = 'done';
      } catch (e) {
        row.error = errorMessage(e);
        row.state = 'error';
      }
    }
    this.bulkRunning = false;
    this.bulkMessage = `Applied ${applied} change(s) across ${rows.length} student(s).`;
  }

  rowStudentRoll(row: BulkRow): string {
    return row.result?.records.find(x => x.is_student)?.roll ?? row.result?.asc?.roll ?? row.roll;
  }

  viewRow(row: BulkRow): void {
    this.inputType = 'roll';
    this.check('roll', this.rowStudentRoll(row));
    window.scrollTo({ top: 0 });
  }
}
