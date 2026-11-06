CREATE TABLE creator_agreement_versions (
 id TEXT PRIMARY KEY, version TEXT NOT NULL UNIQUE, title TEXT NOT NULL, terms TEXT NOT NULL,
 terms_hash TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('draft','active','retired')),
 approval_ref TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, activated_at TEXT
);
CREATE UNIQUE INDEX creator_one_active_agreement ON creator_agreement_versions(status) WHERE status='active';
CREATE TABLE creator_agreement_acceptances (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), agreement_id TEXT NOT NULL REFERENCES creator_agreement_versions(id),
 terms_hash TEXT NOT NULL, accepted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(user_id,agreement_id)
);
CREATE TABLE creator_submissions (
 id TEXT PRIMARY KEY, owner_user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL CHECK(status IN ('draft','submitted','changes_requested','approved','published')),
 current_revision INTEGER NOT NULL, approved_revision INTEGER, published_revision INTEGER,
 submitted_agreement_id TEXT REFERENCES creator_agreement_versions(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX creator_submissions_owner ON creator_submissions(owner_user_id,updated_at);
CREATE TABLE creator_revisions (
 submission_id TEXT NOT NULL REFERENCES creator_submissions(id), revision INTEGER NOT NULL, body TEXT NOT NULL CHECK(json_valid(body)),
 body_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(submission_id,revision)
);
CREATE TABLE creator_reviews (
 id TEXT PRIMARY KEY, submission_id TEXT NOT NULL REFERENCES creator_submissions(id), revision INTEGER NOT NULL, body_hash TEXT NOT NULL,
 reviewer_user_id TEXT NOT NULL REFERENCES users(id), decision TEXT NOT NULL CHECK(decision IN ('approve','changes_requested')),
 reason TEXT NOT NULL, review_checklist TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(review_checklist)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE creator_bindings (
 id TEXT PRIMARY KEY, submission_id TEXT NOT NULL REFERENCES creator_submissions(id), revision INTEGER NOT NULL, body_hash TEXT NOT NULL,
 shopify_product_id TEXT NOT NULL UNIQUE, variant_map TEXT NOT NULL CHECK(json_valid(variant_map)),
 status TEXT NOT NULL CHECK(status IN ('candidate','verified','revoked')), snapshot TEXT CHECK(snapshot IS NULL OR json_valid(snapshot)),
 registered_by TEXT NOT NULL REFERENCES users(id), verified_by TEXT REFERENCES users(id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, verified_at TEXT
);
CREATE INDEX creator_bindings_submission ON creator_bindings(submission_id,status);
CREATE TRIGGER creator_agreement_text_immutable BEFORE UPDATE OF version,title,terms,terms_hash ON creator_agreement_versions BEGIN SELECT RAISE(ABORT,'creator agreement text is immutable'); END;
CREATE TRIGGER creator_agreement_no_delete BEFORE DELETE ON creator_agreement_versions BEGIN SELECT RAISE(ABORT,'creator agreement versions cannot be deleted'); END;
CREATE TRIGGER creator_acceptance_no_update BEFORE UPDATE ON creator_agreement_acceptances BEGIN SELECT RAISE(ABORT,'creator acceptance is immutable'); END;
CREATE TRIGGER creator_acceptance_no_delete BEFORE DELETE ON creator_agreement_acceptances BEGIN SELECT RAISE(ABORT,'creator acceptance cannot be deleted'); END;
CREATE TRIGGER creator_revision_no_update BEFORE UPDATE ON creator_revisions BEGIN SELECT RAISE(ABORT,'creator revision is immutable'); END;
CREATE TRIGGER creator_revision_no_delete BEFORE DELETE ON creator_revisions BEGIN SELECT RAISE(ABORT,'creator revision cannot be deleted'); END;
CREATE TRIGGER creator_review_no_update BEFORE UPDATE ON creator_reviews BEGIN SELECT RAISE(ABORT,'creator review is immutable'); END;
CREATE TRIGGER creator_review_no_delete BEFORE DELETE ON creator_reviews BEGIN SELECT RAISE(ABORT,'creator review cannot be deleted'); END;
