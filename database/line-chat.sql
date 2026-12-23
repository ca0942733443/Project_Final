-- LINE OA inbox foundation.
-- This migration is intentionally independent from sales so receiving a chat
-- never creates a sale or changes inventory.

CREATE TABLE IF NOT EXISTS line_contacts (
  line_contact_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  line_user_id VARCHAR(64) NOT NULL,
  customer_id INT UNSIGNED NULL,
  display_name VARCHAR(255) NULL,
  picture_url VARCHAR(1000) NULL,
  language VARCHAR(20) NULL,
  last_seen_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (line_contact_id),
  UNIQUE KEY uq_line_contacts_line_user_id (line_user_id),
  KEY idx_line_contacts_customer_id (customer_id),
  CONSTRAINT fk_line_contacts_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_conversations (
  conversation_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  line_contact_id BIGINT UNSIGNED NOT NULL,
  status ENUM('NEW', 'OPEN', 'PENDING', 'CLOSED') NOT NULL DEFAULT 'NEW',
  bot_mode ENUM('ACTIVE', 'PAUSED') NOT NULL DEFAULT 'ACTIVE',
  assigned_user_id INT UNSIGNED NULL,
  last_message_preview VARCHAR(500) NULL,
  last_message_at DATETIME NULL,
  closed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (conversation_id),
  UNIQUE KEY uq_chat_conversations_line_contact (line_contact_id),
  KEY idx_chat_conversations_inbox (status, last_message_at),
  KEY idx_chat_conversations_assigned_user (assigned_user_id, status, last_message_at),
  CONSTRAINT fk_chat_conversations_contact
    FOREIGN KEY (line_contact_id) REFERENCES line_contacts (line_contact_id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_chat_conversations_assigned_user
    FOREIGN KEY (assigned_user_id) REFERENCES users (user_id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_messages (
  chat_message_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id BIGINT UNSIGNED NOT NULL,
  direction ENUM('INBOUND', 'OUTBOUND') NOT NULL,
  sender_type ENUM('CUSTOMER', 'BOT', 'AGENT', 'SYSTEM') NOT NULL,
  sender_user_id INT UNSIGNED NULL,
  content_type ENUM('TEXT', 'IMAGE', 'VIDEO', 'AUDIO', 'FILE', 'STICKER', 'POSTBACK', 'SYSTEM') NOT NULL DEFAULT 'TEXT',
  text_content TEXT NULL,
  media_url VARCHAR(1000) NULL,
  line_message_id VARCHAR(100) NULL,
  line_event_id VARCHAR(100) NULL,
  payload JSON NULL,
  delivery_status ENUM('PENDING', 'SENT', 'FAILED') NOT NULL DEFAULT 'PENDING',
  delivery_error VARCHAR(500) NULL,
  line_sent_at DATETIME NULL,
  sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (chat_message_id),
  UNIQUE KEY uq_chat_messages_line_event (line_event_id),
  UNIQUE KEY uq_chat_messages_line_message (line_message_id),
  KEY idx_chat_messages_timeline (conversation_id, sent_at, chat_message_id),
  CONSTRAINT fk_chat_messages_conversation
    FOREIGN KEY (conversation_id) REFERENCES chat_conversations (conversation_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_chat_messages_sender_user
    FOREIGN KEY (sender_user_id) REFERENCES users (user_id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_assignments (
  chat_assignment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id BIGINT UNSIGNED NOT NULL,
  assigned_to_user_id INT UNSIGNED NULL,
  assigned_by_user_id INT UNSIGNED NULL,
  action ENUM('ASSIGNED', 'UNASSIGNED', 'CLOSED', 'REOPENED') NOT NULL,
  note VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (chat_assignment_id),
  KEY idx_chat_assignments_conversation (conversation_id, created_at),
  KEY idx_chat_assignments_assigned_to (assigned_to_user_id, created_at),
  CONSTRAINT fk_chat_assignments_conversation
    FOREIGN KEY (conversation_id) REFERENCES chat_conversations (conversation_id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_chat_assignments_assigned_to
    FOREIGN KEY (assigned_to_user_id) REFERENCES users (user_id)
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_chat_assignments_assigned_by
    FOREIGN KEY (assigned_by_user_id) REFERENCES users (user_id)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
