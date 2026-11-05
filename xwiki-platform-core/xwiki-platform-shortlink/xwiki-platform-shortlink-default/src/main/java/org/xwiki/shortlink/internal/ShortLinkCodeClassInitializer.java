/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
package org.xwiki.shortlink.internal;

import javax.inject.Named;
import javax.inject.Singleton;

import org.xwiki.component.annotation.Component;
import org.xwiki.model.reference.LocalDocumentReference;

import com.xpn.xwiki.doc.AbstractMandatoryClassInitializer;
import com.xpn.xwiki.objects.classes.BaseClass;

/**
 * Defines {@code XWiki.ShortLinkCodeClass}: one object per page holding its stable short code.
 *
 * @version $Id$
 * @since 18.1.0
 */
@Component
@Named("XWiki.ShortLinkCodeClass")
@Singleton
public class ShortLinkCodeClassInitializer extends AbstractMandatoryClassInitializer
{
    /**
     * The reference of the short link code class.
     */
    public static final LocalDocumentReference REFERENCE = new LocalDocumentReference("XWiki", "ShortLinkCodeClass");

    /**
     * The name of the code property.
     */
    public static final String PROPERTY_CODE = "code";

    /**
     * The name of the creation date property.
     */
    public static final String PROPERTY_CREATED = "created";

    /**
     * Default constructor.
     */
    public ShortLinkCodeClassInitializer()
    {
        super(REFERENCE);
    }

    @Override
    protected void createClass(BaseClass xclass)
    {
        xclass.addTextField(PROPERTY_CODE, "Code", 12);
        xclass.addDateField(PROPERTY_CREATED, "Created");
    }
}
