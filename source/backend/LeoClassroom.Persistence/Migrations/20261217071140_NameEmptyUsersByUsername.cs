using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace LeoClassroom.Persistence.Migrations
{
    /// <summary>
    ///     Users stored before the username fallback (<c>UserNames.OrUsername</c>) with neither a first nor a last
    ///     name get their username as first name, so they stop showing as empty rows before their next login or sync.
    /// </summary>
    public partial class NameEmptyUsersByUsername : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                UPDATE leo_classroom."User"
                SET "FirstName" = "StudentId", "LastName" = ''
                WHERE btrim("FirstName") = '' AND btrim("LastName") = '';
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // which names were empty is not recorded; the next login or LDAP sync puts back whatever the directory has
        }
    }
}
