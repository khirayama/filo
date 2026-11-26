-- Opening an article from a list marks it read unless the user turns this off.
-- Readers usually expect this, so existing users start with it on as well.
ALTER TABLE user_settings
  ADD COLUMN mark_read_on_open INTEGER NOT NULL DEFAULT 1
    CHECK (mark_read_on_open IN (0, 1));
