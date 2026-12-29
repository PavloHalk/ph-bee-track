import Model from './Model.js';
import {executeSql} from "../pyapi.js";
import {toSqlDateTime} from "../utils.js";

export default class Track extends Model {
    get table() {
        return 'tracks';
    }

    async save() {
        try {
            if (!this.id) {
                const result = await executeSql(
                    `INSERT INTO tracks (user_id, task_id, started_at, stopped_at) VALUES(?, ?, ?, ?) RETURNING id`,
                    [this.userId, this.taskId, this.startedAt, this.stoppedAt]
                );
                this.id = result[0].id;
            } else {
                await executeSql(
                    `UPDATE tracks SET user_id=?, task_id=?, started_at=?, stopped_at=? WHERE id=?`,
                    [this.userId, this.taskId, this.startedAt, this.stoppedAt, this.id]
                );
            }
        } catch (err) {
            throw err;
        }
    }
    
    async delete() {
        if (!this.id) return;
        await executeSql(`DELETE FROM tracks WHERE id=?`, [this.id]);
        this.id = null;
    }

    // Tracks that overlap the local year [year-01-01, (year+1)-01-01).
    // The boundaries are local dates converted to UTC, because
    // started_at/stopped_at are stored in UTC.
    static async getYearRecords(userId, year, includeArchived = false) {
        const start = toSqlDateTime(new Date(year, 0, 1));
        const end = toSqlDateTime(new Date(year + 1, 0, 1));
        const archivedFilter = includeArchived ? '' : ' AND tk.is_deleted = 0';
        const sql = `SELECT tr.* FROM tracks tr
                                LEFT JOIN tasks tk ON tk.id = tr.task_id
                                WHERE tr.user_id = ?
                                AND tr.started_at < ?
                                AND tr.stopped_at >= ?${archivedFilter}`;

        return await executeSql(sql, [userId, end, start]);
    }

    // All tracks ever recorded for a single task (the whole period, no limit).
    static async getAllForTask(taskId) {
        const sql = `SELECT started_at, stopped_at FROM tracks WHERE task_id = ?`;
        return await executeSql(sql, [taskId]);
    }

    // Same set as getAllForTask, but with the ids and in chronological order — the
    // rows the time editor puts on screen and writes back through replaceForTask.
    static async getRecordsForTask(taskId) {
        const sql = `SELECT id, started_at, stopped_at FROM tracks
                            WHERE task_id = ?
                            ORDER BY started_at, id`;

        return await executeSql(sql, [taskId]);
    }

    // The task's records that end after the given moment (a Date), i.e. all that can
    // contribute to a period starting there.
    static async getForTaskSince(taskId, since) {
        const sql = `SELECT id, started_at, stopped_at FROM tracks
                            WHERE task_id = ?
                            AND stopped_at > ?`;

        return await executeSql(sql, [taskId, toSqlDateTime(since)]);
    }

    // Makes the task's stored records match `intervals` exactly — a list of
    // { startedAt, stoppedAt } SQL strings, already sorted and free of overlaps.
    // The existing rows are reused (updated in place) instead of being wiped and
    // re-inserted, so ids survive wherever possible and untouched rows cost no query;
    // surplus rows are deleted, missing ones inserted.
    static async replaceForTask(userId, taskId, intervals) {
        const existing = await this.getRecordsForTask(taskId);

        for (let i = 0; i < intervals.length; i++) {
            const { startedAt, stoppedAt } = intervals[i];

            if (i >= existing.length) {
                await executeSql(
                    `INSERT INTO tracks (user_id, task_id, started_at, stopped_at) VALUES(?, ?, ?, ?)`,
                    [userId, taskId, startedAt, stoppedAt]
                );
                continue;
            }

            if (existing[i].started_at === startedAt && existing[i].stopped_at === stoppedAt) continue;

            await executeSql(
                `UPDATE tracks SET started_at=?, stopped_at=? WHERE id=?`,
                [startedAt, stoppedAt, existing[i].id]
            );
        }

        const surplus = existing.slice(intervals.length).map((row) => row.id);
        if (surplus.length) {
            await executeSql(
                `DELETE FROM tracks WHERE id IN (${surplus.map(() => '?').join(', ')})`,
                surplus
            );
        }
    }

    // Tracks that overlap the week [monday, monday + 7 days).
    // monday — local date (Monday at 00:00); the boundaries are converted to UTC,
    // because started_at/stopped_at are stored in UTC.
    static async getWeekRecords(userId, monday, includeArchived = false) {
        const start = toSqlDateTime(monday);
        const end = new Date(monday);
        end.setDate(end.getDate() + 7);
        const endStr = toSqlDateTime(end);
        const archivedFilter = includeArchived ? '' : ' AND tk.is_deleted = 0';

        const sql = `SELECT tr.id, tr.started_at, tr.stopped_at, tr.task_id,
                                tk.name AS task_name, tk.color AS task_color
                            FROM tracks tr
                            LEFT JOIN tasks tk ON tk.id = tr.task_id
                            WHERE tr.user_id = ?
                            AND tr.started_at < ?
                            AND tr.stopped_at >= ?${archivedFilter}`;

        return await executeSql(sql, [userId, endStr, start]);
    }
}