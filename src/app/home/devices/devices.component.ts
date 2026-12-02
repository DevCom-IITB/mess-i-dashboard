import { Component, EventEmitter, Input, Output } from '@angular/core';
import { StudentdataService } from '../../studentdata.service';

// A sync request newer than the last successful sync by this much means the last sync failed
const FAILED_SYNC_GRACE_MS = 5 * 60 * 1000;

@Component({
  selector: 'app-devices',
  templateUrl: './devices.component.html',
  styleUrls: ['./devices.component.css']
})
export class DevicesComponent {

  @Input() device : any ;
  @Output() changed = new EventEmitter<void>();

  busy = false;

  constructor(private data_service: StudentdataService) { }

  get title(): string {
    return this.device?.label || `Device ${this.device?.number ?? this.device?.id}`;
  }

  get lastSync(): string | null {
    return this.device?.last_sync ?? this.device?.sync ?? null;
  }

  get lastSyncFailed(): boolean {
    const attempt = this.parse(this.device?.last_sync_attempt);
    if (!attempt) return false;
    const success = this.parse(this.device?.last_sync);
    return !success || attempt.getTime() - success.getTime() > FAILED_SYNC_GRACE_MS;
  }

  get canManage(): boolean {
    return !!this.device?.device_id;
  }

  parse(value: any): Date | null {
    if (!value) return null;
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  formatTime(value: any): string {
    const d = this.parse(value);
    if (!d) return 'never';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true
    });
  }

  ago(value: any): string {
    const d = this.parse(value);
    if (!d) return '';
    const mins = Math.round((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.round(mins / 60);
    if (hours < 48) return `${hours} h ago`;
    return `${Math.round(hours / 24)} days ago`;
  }

  rename(): void {
    if (!this.canManage || this.busy) return;
    const label = window.prompt('Name for this device (leave empty to reset):', this.device.label || '');
    if (label === null) return;
    this.busy = true;
    this.data_service.renameDevice(this.device.device_id, label.trim()).subscribe({
      next: (res: any) => { this.device.label = res?.label ?? null; this.busy = false; },
      error: () => { this.busy = false; window.alert('Could not rename the device.'); }
    });
  }

  remove(): void {
    if (!this.canManage || this.busy) return;
    const ok = window.confirm(
      `Remove ${this.title} (${this.device.hostel}) from the list?\n\n` +
      'The tablet stays logged in and shows up again the next time it syncs.');
    if (!ok) return;
    this.busy = true;
    this.data_service.removeDevice(this.device.device_id).subscribe({
      next: () => { this.busy = false; this.changed.emit(); },
      error: () => { this.busy = false; window.alert('Could not remove the device.'); }
    });
  }
}
