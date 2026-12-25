CREATE TABLE _metadata (source_md5 TEXT, imported_at TEXT, source_path TEXT);
CREATE TABLE cmyc (
	cc SMALLINT, 
	mc SMALLINT, 
	y INTEGER, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE cmymc (
	cc SMALLINT, 
	mc SMALLINT, 
	y INTEGER, 
	m SMALLINT, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE cmymv (
	cc SMALLINT, 
	mc FLOAT, 
	y INTEGER, 
	m SMALLINT, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE TABLE cmyv (
	cc SMALLINT, 
	mc FLOAT, 
	y INTEGER, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE TABLE cyc (
	cc SMALLINT, 
	y INTEGER, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE cymc (
	cc SMALLINT, 
	y INTEGER, 
	m SMALLINT, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE cymv (
	cc SMALLINT, 
	y INTEGER, 
	m SMALLINT, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE TABLE cyv (
	cc SMALLINT, 
	y INTEGER, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE TABLE yc (
	y INTEGER, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE ymc (
	y INTEGER, 
	m SMALLINT, 
	condition BIGINT, 
	drivers BIGINT, 
	passengers BIGINT, 
	pedestrians BIGINT, 
	cyclists BIGINT, 
	num_crashes BIGINT
);
CREATE TABLE ymv (
	y INTEGER, 
	m SMALLINT, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE TABLE yv (
	y INTEGER, 
	hit_run BIGINT, 
	towed BIGINT, 
	disabled BIGINT
);
CREATE INDEX cc_mc_y ON cmyv(cc, mc, y);
CREATE INDEX cc_mc_y_condition ON cmyc(cc, mc, y, condition);
CREATE INDEX cc_mc_y_m ON cmymv(cc, mc, y, m);
CREATE INDEX cc_mc_y_m_condition ON cmymc(cc, mc, y, m, condition);
CREATE INDEX cc_y ON cyv(cc, y);
CREATE INDEX cc_y_condition ON cyc(cc, y, condition);
CREATE INDEX cc_y_m ON cymv(cc, y, m);
CREATE INDEX cc_y_m_condition ON cymc(cc, y, m, condition);
CREATE INDEX ix_cmyc_cc ON cmyc (cc);
CREATE INDEX ix_cmyc_condition ON cmyc (condition);
CREATE INDEX ix_cmyc_mc ON cmyc (mc);
CREATE INDEX ix_cmyc_y ON cmyc (y);
CREATE INDEX ix_cmymc_cc ON cmymc (cc);
CREATE INDEX ix_cmymc_condition ON cmymc (condition);
CREATE INDEX ix_cmymc_m ON cmymc (m);
CREATE INDEX ix_cmymc_mc ON cmymc (mc);
CREATE INDEX ix_cmymc_y ON cmymc (y);
CREATE INDEX ix_cmymv_cc ON cmymv (cc);
CREATE INDEX ix_cmymv_m ON cmymv (m);
CREATE INDEX ix_cmymv_mc ON cmymv (mc);
CREATE INDEX ix_cmymv_y ON cmymv (y);
CREATE INDEX ix_cmyv_cc ON cmyv (cc);
CREATE INDEX ix_cmyv_mc ON cmyv (mc);
CREATE INDEX ix_cmyv_y ON cmyv (y);
CREATE INDEX ix_cyc_cc ON cyc (cc);
CREATE INDEX ix_cyc_condition ON cyc (condition);
CREATE INDEX ix_cyc_y ON cyc (y);
CREATE INDEX ix_cymc_cc ON cymc (cc);
CREATE INDEX ix_cymc_condition ON cymc (condition);
CREATE INDEX ix_cymc_m ON cymc (m);
CREATE INDEX ix_cymc_y ON cymc (y);
CREATE INDEX ix_cymv_cc ON cymv (cc);
CREATE INDEX ix_cymv_m ON cymv (m);
CREATE INDEX ix_cymv_y ON cymv (y);
CREATE INDEX ix_cyv_cc ON cyv (cc);
CREATE INDEX ix_cyv_y ON cyv (y);
CREATE INDEX ix_yc_condition ON yc (condition);
CREATE INDEX ix_yc_y ON yc (y);
CREATE INDEX ix_ymc_condition ON ymc (condition);
CREATE INDEX ix_ymc_m ON ymc (m);
CREATE INDEX ix_ymc_y ON ymc (y);
CREATE INDEX ix_ymv_m ON ymv (m);
CREATE INDEX ix_ymv_y ON ymv (y);
CREATE INDEX ix_yv_y ON yv (y);
CREATE INDEX y ON yv(y);
CREATE INDEX y_condition ON yc(y, condition);
CREATE INDEX y_m ON ymv(y, m);
CREATE INDEX y_m_condition ON ymc(y, m, condition);
