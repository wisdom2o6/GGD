INSERT INTO character_classes (id, code, name, description) VALUES
  (1, 'SWORD_CULTIVATOR', 'Kiếm Tu', 'Cận chiến, cơ động và không chiến'),
  (2, 'SPELL_CULTIVATOR', 'Pháp Tu', 'Tầm xa và kiểm soát không gian'),
  (3, 'FORMATION_MASTER', 'Trận Sư', 'Phòng thủ, phản đòn và hỗ trợ đồng đội');

INSERT INTO realms (id, code, name, rank_order, max_stage) VALUES
  (1, 'QI_REFINING', 'Luyện Khí', 1, 9),
  (2, 'FOUNDATION_ESTABLISHMENT', 'Trúc Cơ', 2, 9),
  (3, 'GOLDEN_CORE', 'Kim Đan', 3, 9);

-- Historical Phase 2 dimensions from src/shared/config.ts at migration creation.
INSERT INTO maps (id, code, name, width, height, map_type) VALUES
  ('adb80080-d171-4387-a891-020000000001', 'COMBAT_ARENA', 'Đấu trường Phase 2', 1280, 720, 'ARENA');
