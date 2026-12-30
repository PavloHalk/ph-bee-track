import Model from './Model.js'
import {executeSql} from "../pyapi.js";
import {toSqlDateTime} from "../utils.js";

export default class Task extends Model {
    get table() {
        return 'tasks';
    }

    static async getById(id) {
        try {
            const result = await executeSql("SELECT * FROM tasks WHERE id=?", [id]);
            return this.#fillTask(result);
        } catch (err) {
            throw err;
        }
    }
    
    static async allForUser(userId, includeArchived = false) {
        let sql = `SELECT * FROM tasks WHERE user_id=?`;
        if (!includeArchived) {
            sql += ' AND is_deleted=0';
        }
        sql += ' ORDER BY created_at DESC';

        return await executeSql(sql, [userId]);
    }

    async save() {
        const date = toSqlDateTime();

        let result;
        try {
            if (!this.id) {
                result = await executeSql(
                    `INSERT INTO tasks (user_id, name, description, color, play_sound, time_aim, time_elapsed, time_elapsed_total, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [this.userId, this.taskName, this.description, this.color, this.playSound, this.timeAim, this.timeElapsed, this.timeElapsedTotal, date]
                );
            } else {
                result = await executeSql(
                    `UPDATE tasks SET name=?, description=?, color=?, play_sound=?, time_aim=?, time_elapsed=?, time_elapsed_total=? WHERE id=?`,
                    [this.taskName, this.description, this.color, this.playSound, this.timeAim, this.timeElapsed, this.timeElapsedTotal, this.id]
                );
            }

            return result.status === 'success';
        } catch (err) {
            throw err;
        }
    }
    
    // Writes only the "notify when the goal is reached" flag. A full save() would also
    // write the time counters, which a running timer may be updating meanwhile.
    async savePlaySound() {
        await executeSql(`UPDATE tasks SET play_sound=? WHERE id=?`, [this.playSound ? 1 : 0, this.id]);
    }

    async archive() {
        await executeSql(`UPDATE tasks SET is_deleted=1 WHERE id=?`, [this.id]);
    }

    // How many tasks a bee has: only the archived ones, or all of them.
    static async countForUser(userId, archivedOnly = false) {
        const archivedFilter = archivedOnly ? ' AND is_deleted=1' : '';
        const result = await executeSql(
            `SELECT COUNT(*) AS tasks_count FROM tasks WHERE user_id=?${archivedFilter}`,
            [userId]
        );
        return Number(result[0].tasks_count);
    }

    // Permanently deletes a bee's tasks (only the archived ones, or all of them)
    // together with their tracks. The tracks go first, while the subquery can still
    // find their tasks; otherwise they would linger as orphans that the statistics
    // (which LEFT JOIN tasks) would keep counting.
    static async deleteForUser(userId, archivedOnly = false) {
        const archivedFilter = archivedOnly ? ' AND is_deleted=1' : '';

        await executeSql(
            `DELETE FROM tracks WHERE task_id IN (SELECT id FROM tasks WHERE user_id=?${archivedFilter})`,
            [userId]
        );
        await executeSql(`DELETE FROM tasks WHERE user_id=?${archivedFilter}`, [userId]);
    }

    static #fillTask(result) {
        if (Array.isArray(result) && result.length) {
            const task = new Task();
            task.id = result[0].id;
            task.userId = result[0].user_id;
            task.taskName = result[0].name;
            task.description = result[0].description;
            task.color = result[0].color;
            task.playSound = Number(result[0].play_sound) ? 1 : 0;
            task.timeElapsed = Number(result[0].time_elapsed);
            task.timeElapsedTotal = Number(result[0].time_elapsed_total);
            task.timeAim = Number(result[0].time_aim);
            task.isArchived = !!result[0].is_deleted;
            task.created_at = result[0].created_at;

            return task;
        } else {
            throw new Error("No such task.");
        }
    }
}