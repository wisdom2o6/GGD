import { CULTIVATION_VERSION, REALM_CODES, isCultivationPosition, nextCultivation,
  type CultivationPosition, type RealmCode } from '../../shared/cultivation.ts';
import type { CultivationFailure, CultivationOrder } from '../../shared/cultivationProtocol.ts';
import type { InventoryView, ItemCode } from '../../shared/items.ts';
import { nextObjective, validCounts } from '../../shared/quests.ts';
import { DatabaseError, type Database } from './database.ts';
import { lockExperienceCharacter, scopeParameters, type CharacterScope } from './experience.ts';
import { debitWallet, readInventory, readItems } from './inventory.ts';

interface RealmRow { id: number; code: RealmCode; name: string; rank_order: number; max_stage: number }
type Result = { reason: CultivationFailure } | {
  current: CultivationPosition; name: string; destination: CultivationPosition; inventory: InventoryView;
};

export function createCultivationRepository(db: Database) {
  return {
    advance(scope: CharacterScope, order: CultivationOrder, authorized: () => boolean, signal: AbortSignal, receiptOnly = false) {
      return db.transaction(async (sql): Promise<Result> => {
        if (order.config !== CULTIVATION_VERSION || !isCultivationPosition(order.source)) return { reason: 'STALE' };
        const progress = await lockExperienceCharacter(sql, scope);
        if (!progress) return { reason: 'DENIED' };
        const id = scope.characterId;
        const fingerprint = ['cultivation', order.config, order.source.realm, order.source.stage].join(':');
        const { rows: [receipt] } = await sql.query<{ fingerprint: string }>(
          'SELECT fingerprint FROM character_inventory_operations WHERE character_id = $1 AND request_id = $2', [id, order.requestId]);
        const transition = nextCultivation(order.source);
        if (receipt && (receipt.fingerprint !== fingerprint || !transition)) return { reason: 'CONFLICT' };
        if (!receipt && receiptOnly) return { reason: 'NO_RECEIPT' };
        if (!receipt && !authorized()) return { reason: 'DENIED' };

        const { rows: [character] } = await sql.query<{ realm_id: number; realm_stage: number }>(
          'SELECT realm_id,realm_stage FROM characters WHERE id = $1', [id]);
        const { rows: realms } = await sql.query<RealmRow>(
          'SELECT id,code,name,rank_order,max_stage FROM realms WHERE code = ANY($1::text[]) ORDER BY rank_order', [REALM_CODES]);
        const realm = realms.find(row => row.id === character.realm_id);
        if (!realm || realms.length !== REALM_CODES.length ||
            realms.some((row, index) => row.code !== REALM_CODES[index] || row.max_stage !== 9) ||
            character.realm_stage < 1 || character.realm_stage > realm.max_stage) return { reason: 'STALE' };
        const current = { realm: realm.code, stage: character.realm_stage };
        if (receipt && transition) return { current, name: realm.name, destination: transition.next, inventory: await readInventory(sql, id) };
        if (current.realm !== order.source.realm || current.stage !== order.source.stage) return { reason: 'STALE' };
        if (!transition) return { reason: 'MAXIMUM' };
        const { rows: [quest] } = await sql.query<{ objective_counts: number[] }>(`SELECT objective_counts FROM character_quests
          WHERE character_id = $1 AND quest_id = 'Q003' AND completed_at IS NOT NULL`, [id]);
        if (!quest || !validCounts('Q003', quest.objective_counts) || nextObjective('Q003', quest.objective_counts) !== -1) {
          return { reason: 'QUEST' };
        }
        const { costs, next } = transition;
        if (progress.level < costs.level) return { reason: 'LEVEL' };
        const { rows: [wallet] } = await sql.query<{ linh_thach: string }>(
          'SELECT linh_thach FROM character_wallets WHERE character_id = $1', [id]);
        if (!wallet || BigInt(wallet.linh_thach) < BigInt(costs.stones)) return { reason: 'FUNDS' };
        const remaining = new Map<ItemCode, number>([['LINH_THAO', costs.herb], ['LINH_THU_HACH', costs.core]]);
        const deductions = [];
        for (const item of await readItems(sql, id)) {
          const quantity = Math.min(item.quantity, remaining.get(item.code) ?? 0);
          if (item.slot === null || !quantity) continue;
          deductions.push({ ...item, left: item.quantity - quantity });
          remaining.set(item.code, remaining.get(item.code)! - quantity);
        }
        if ([...remaining.values()].some(quantity => quantity > 0)) return { reason: 'MATERIALS' };
        if (!authorized()) return { reason: 'DENIED' };
        await debitWallet(sql, id, costs.stones);
        for (const item of deductions) {
          if (item.left === 0) await sql.query('DELETE FROM inventory_items WHERE id = $1 AND character_id = $2', [item.id, id]);
          else await sql.query('UPDATE inventory_items SET quantity = $3 WHERE id = $1 AND character_id = $2', [item.id, id, item.left]);
        }
        const destination = realms.find(row => row.code === next.realm)!;
        const updated = await sql.query(`UPDATE characters SET realm_id = $4, realm_stage = $5, updated_at = now()
          WHERE id = $1 AND account_id = $2 AND map_id = $3 AND realm_id = $6 AND realm_stage = $7`,
        [...scopeParameters(scope), destination.id, next.stage, realm.id, current.stage]);
        if (updated.rowCount !== 1) throw new DatabaseError('CULTIVATION_CONFLICT');
        await sql.query(`INSERT INTO character_inventory_operations(character_id,request_id,fingerprint)
          VALUES($1,$2,$3)`, [id, order.requestId, fingerprint]);
        const inventory = await readInventory(sql, id);
        if (!authorized()) throw new DatabaseError('CULTIVATION_AUTHORITY_ENDED');
        return { current: next, name: destination.name, destination: next, inventory };
      }, { background: true, signal, uncertainCommitCode: 'CULTIVATION_COMMIT_UNKNOWN' });
    },
  };
}
export type CultivationRepository = ReturnType<typeof createCultivationRepository>;
