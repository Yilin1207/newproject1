ALTER TABLE achievement_definitions ADD COLUMN experience_reward smallint NOT NULL DEFAULT 25 CHECK(experience_reward >= 0);
