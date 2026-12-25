CREATE TABLE _metadata (source_md5 TEXT, imported_at TEXT, source_path TEXT);
CREATE TABLE "occupants" ("id" INTEGER PRIMARY KEY, "crash_id" INTEGER, "vehicle_id" INTEGER, "on" SMALLINT, "condition" SMALLINT, "pos" SMALLINT, "eject" SMALLINT, "age" SMALLINT, "sex" TEXT, "inj_loc" SMALLINT, "inj_type" SMALLINT, "med_refused" TEXT, "safety_avail" SMALLINT, "safety_used" SMALLINT, "airbag" SMALLINT, "hospital" TEXT);
CREATE INDEX crash_id ON occupants(crash_id);
