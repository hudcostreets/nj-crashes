from os import environ, path
from os.path import basename, dirname, join

PKG_DIR = dirname(__file__)
ROOT_DIR = dirname(PKG_DIR)

DATA_RELPATH = 'data'
DATA_DIR = join(ROOT_DIR, DATA_RELPATH)
SRI_DIR = join(ROOT_DIR, '.sri')
WWW_DIR = join(ROOT_DIR, 'www')
PUBLIC_DIR = join(WWW_DIR, 'public')
PLOTS_DIR = join(PUBLIC_DIR, 'plots')
PKG_NAME = basename(PKG_DIR)

HOMICIDES_PQT = join(DATA_DIR, 'homicides.parquet')
COUNTY_HOMICIDES_PQT = join(DATA_DIR, 'county_homicides.parquet')
CDE_HOMICIDES_PQT = join(DATA_DIR, 'cde_homicides.parquet')

# Homicide model (`specs/homicide-harmonization.md`): NJSP's Uniform Crime Reports live in `crime/`, the tables parsed
# or fetched from them and from the FBI in `crime/data/`.
CRIME_DIR = join(ROOT_DIR, 'crime')
CRIME_DATA_DIR = join(CRIME_DIR, 'data')
SP_AGENCIES_PQT = join(CRIME_DATA_DIR, 'sp_agencies.parquet')
SP_TOWNS_PQT = join(CRIME_DATA_DIR, 'sp_towns.parquet')
FBI_AGENCIES_PQT = join(CRIME_DATA_DIR, 'fbi_agencies.parquet')
FBI_AGENCY_MONTHS_PQT = join(CRIME_DATA_DIR, 'fbi_agency_months.parquet')
HOMICIDE_ESTIMATES_PQT = join(CRIME_DATA_DIR, 'homicide_estimates.parquet')

COUNTY_CITY_CODES_PQT = join(DATA_DIR, 'county-city-codes.parquet')

MUNIS_GEOJSON = join(PUBLIC_DIR, "Municipal_Boundaries_of_NJ.geojson")

# Root for pipeline side-effect artifacts published to object storage (distinct
# from the DVX cache remote, which `.dvc/config` configures). Every `*_S3`
# constant in `njsp/paths.py` / `njdot/paths.py` derives from this, for both the
# uploads and the fallbacks downstream stages read from — so overriding it
# redirects a whole pipeline run away from prod, e.g. Batch runs use
# `NJC_S3=s3://crashes/.batch-scratch`.
#
# The default is the HCCS R2 bucket, reached over the S3 API: callers need
# `AWS_ENDPOINT_URL` = the HCCS R2 endpoint + R2 keys, which the daily (GHA
# env), Batch job defs, and `infra/r2-run` all provide. Without them a call
# hits AWS S3's unrelated `crashes` bucket and fails (AccessDenied).
S3 = environ.get('NJC_S3', 's3://crashes').rstrip('/')


def relpath(dst: str, src: str = ROOT_DIR) -> str:
    return path.relpath(dst, src)


def resolve(relpath: str) -> str:
    """Resolve a repo-root-relative path to absolute."""
    return join(ROOT_DIR, relpath)
