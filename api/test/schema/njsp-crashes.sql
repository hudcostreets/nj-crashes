CREATE TABLE _metadata (source_md5 TEXT, imported_at TEXT, source_path TEXT);
CREATE TABLE crashes (
	id SMALLINT, 
	cc SMALLINT, 
	mc SMALLINT, 
	dt TIMESTAMP, 
	tk SMALLINT, 
	ti SMALLINT, 
	dk SMALLINT, 
	ok SMALLINT, 
	pk SMALLINT, 
	bk SMALLINT, 
	location TEXT, 
	street TEXT, 
	highway TEXT, 
	type_source TEXT
);
CREATE INDEX cc_mc_dt ON crashes(cc, mc, dt);
CREATE INDEX dt ON crashes(dt);
CREATE INDEX ix_crashes_id ON crashes (id);
