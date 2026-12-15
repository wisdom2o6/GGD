INSERT INTO maps (id, code, name, width, height, map_type) VALUES
  ('adb80080-d171-4387-a891-020000000003', 'THIEN_CO_CITY', 'Thiên Cơ Thành', 2400, 2400, 'WORLD'),
  ('adb80080-d171-4387-a891-020000000004', 'HUYEN_CO_RUINS', 'Huyền Cơ Di Tích', 3200, 3200, 'WORLD');

ALTER TABLE character_loot_drops
  DROP CONSTRAINT character_loot_drops_x_check,
  DROP CONSTRAINT character_loot_drops_y_check,
  ADD CONSTRAINT character_loot_drops_map_bounds CHECK (
    (map_id = 'adb80080-d171-4387-a891-020000000002' AND x BETWEEN 0 AND 2400 AND y BETWEEN 0 AND 2400) OR
    (map_id = 'adb80080-d171-4387-a891-020000000004' AND x BETWEEN 0 AND 3200 AND y BETWEEN 0 AND 3200)
  );
