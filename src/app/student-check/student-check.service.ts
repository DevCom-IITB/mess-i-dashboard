import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AuthService } from '../auth.service';
import { environment } from '../../environments/environment';

export type LookupType = 'roll' | 'csn' | 'hex';

export interface Issue { code: string; message: string; roll: string | null; }

export interface AscRecord { roll: string; name: string; hostel: string; room: string; csn: string; hex: string; }

export interface DbRecord {
  roll: string; name: string; hostel: string; room: string; hex: string; csn: string | null;
  mess_allowed: boolean; is_student: boolean; holds_query_card: boolean;
  compare: { hex?: boolean | null; name?: boolean; hostel?: boolean; room?: boolean };
}

export interface CheckResult {
  query: { type: LookupType; value: string; roll: string | null; csn: string | null; hex: string | null };
  asc: AscRecord | null;
  asc_error: string | null;
  records: DbRecord[];
  issues: Issue[];
  can_add: boolean;
  can_fix: boolean;
}

export interface PlanChange { roll: string; field: string; from: string; to: string; reason: string; }

export interface FixPlan { roll: string; changes: PlanChange[]; unresolved: { roll: string; reason: string }[]; }

/** First value of an HTTP observable as a promise (this project's rxjs has no firstValueFrom). */
function firstValueFrom<T>(obs: Observable<T>): Promise<T> {
  return new Promise((resolve, reject) => { obs.subscribe({ next: resolve, error: reject }); });
}

/** Admin-only student checks against ASC (/api/admin/students/*). */
@Injectable({ providedIn: 'root' })
export class StudentCheckService {
  private base = environment.backendURL + '/api/admin/students';

  constructor(private http: HttpClient, private auth: AuthService) { }

  private get options() {
    return { headers: { 'x-access-token': this.auth.getToken() ?? '', 'rejectUnauthorized': 'false' }, withCredentials: true };
  }

  check(type: LookupType, value: string): Promise<CheckResult> {
    return firstValueFrom(this.http.get<CheckResult>(`${this.base}/check`, { ...this.options, params: { type, value } }));
  }

  fixPlan(roll: string): Promise<FixPlan> {
    return firstValueFrom(this.http.get<FixPlan>(`${this.base}/fix-plan`, { ...this.options, params: { roll } }));
  }

  applyFix(roll: string, changes: PlanChange[]): Promise<{ applied: number; plan: FixPlan }> {
    return firstValueFrom(this.http.post<{ applied: number; plan: FixPlan }>(`${this.base}/fix`, { roll, changes }, this.options));
  }

  add(roll: string): Promise<CheckResult> {
    return firstValueFrom(this.http.post<CheckResult>(`${this.base}/add`, { roll }, this.options));
  }
}

/** Server error message from an HttpErrorResponse. */
export function errorMessage(e: any): string {
  if (e?.status === 403) return 'Admins only.';
  if (e?.status === 0) return 'Could not reach the server.';
  return e?.error?.error || (typeof e?.error === 'string' ? e.error : '') || e?.message || 'Something went wrong.';
}
