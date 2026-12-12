import { api, viewerTimeZone } from './client';

/**
 * The dashboard - every signed-in person's view of how the team is doing.
 * Read-only. `DASHBOARD.md`.
 */

export type DashboardPeriod = 'today' | '7d' | '30d';

/** Mirrors Dashboard in backend/src/db/dashboard.ts. */
export interface Dashboard {
  period: DashboardPeriod;
  since: string;
  team: {
    leadsIn: number;
    callsMade: number;
    talkedTo: number;
    sold: number;
    callbacksDue: number;
    callbacksOverdue: number;
  };
  me: {
    pickedUp: number;
    callsMade: number;
    talkedTo: number;
    sold: number;
    callbacksDue: number;
    callbacksOverdue: number;
  };
  /** Best first. */
  agents: { agentId: number; name: string; sold: number; talkedTo: number; callsMade: number }[];
  funnel: { leadsIn: number; replied: number; finished: number; talkedTo: number; sold: number };
  myFunnel: { pickedUp: number; called: number; talkedTo: number; sold: number };
  /** Oldest first, today last. `day` is `YYYY-MM-DD` on the viewer's calendar. */
  days: { day: string; leadsIn: number; sold: number }[];
  queue: {
    key: string;
    name: string;
    total: number;
    tiers: { name: string; n: number }[];
    waitingSince: string | null;
  }[];
  seri: {
    made: number;
    answered: number;
    voicemail: number;
    noAnswer: number;
    outcomes: {
      transferred: number;
      transferMissed: number;
      callbackBooked: number;
      linkSent: number;
      notInterested: number;
      hungUp: number;
    };
  };
}

export async function getDashboard(period: DashboardPeriod): Promise<Dashboard> {
  const { data } = await api.get<Dashboard>('/dashboard', { params: { period, tz: viewerTimeZone() } });
  return data;
}
